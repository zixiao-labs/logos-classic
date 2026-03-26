//! Global state management for the language service

use std::cell::RefCell;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use logos_core::Document;
use logos_index::{IncrementalIndexer, IndexingProgressEvent, ProjectIndexer, SymbolIndex, TodoIndex};
use logos_parser::LanguageParser;
use logos_psi::PsiFile;
use tree_sitter::Tree;
use crate::lsp_proxy::LspProxyManager;

/// Intelligence mode
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum IntelligenceMode {
    /// Basic mode - lightweight LSP
    #[default]
    Basic,
    /// Smart mode - full project indexing
    Smart,
}

/// Global state for the language service daemon
pub struct State {
    /// Open documents by URI
    pub documents: HashMap<String, Document>,
    /// Cached parse trees by URI (for incremental parsing)
    pub cached_trees: HashMap<String, Tree>,
    /// Shared parser instance
    pub parser: RefCell<LanguageParser>,
    /// Symbol index (Basic mode)
    pub symbol_index: SymbolIndex,
    /// TODO index
    pub todo_index: TodoIndex,
    /// PSI files — eagerly built semantic trees for open documents
    pub psi_files: HashMap<String, PsiFile>,
    /// Project indexer (Smart mode)
    pub project_indexer: Option<Arc<ProjectIndexer>>,
    /// Current intelligence mode
    pub mode: IntelligenceMode,
    /// Whether the server has been initialized
    pub initialized: bool,
    /// Root path of the workspace
    pub root_path: Option<String>,
    /// Incremental change tracker for debounced reindexing
    pub incremental_indexer: IncrementalIndexer,
    /// Timestamp of the last document change (for 500ms debounce)
    pub last_change_instant: Option<std::time::Instant>,
    /// External LSP proxy manager (interior mutability for use from &self handlers)
    pub lsp_proxy: RefCell<LspProxyManager>,
}

impl State {
    pub fn new() -> Self {
        Self {
            documents: HashMap::new(),
            cached_trees: HashMap::new(),
            parser: RefCell::new(LanguageParser::new()),
            symbol_index: SymbolIndex::new(),
            todo_index: TodoIndex::new(),
            psi_files: HashMap::new(),
            project_indexer: None,
            mode: IntelligenceMode::Basic,
            initialized: false,
            root_path: None,
            incremental_indexer: IncrementalIndexer::new(),
            last_change_instant: None,
            lsp_proxy: RefCell::new(LspProxyManager::new()),
        }
    }

    /// Switch to Smart mode and start indexing
    pub fn enable_smart_mode(
        &mut self,
        notify: &mut dyn FnMut(IndexingProgressEvent),
    ) -> Result<(), String> {
        if self.mode == IntelligenceMode::Smart {
            return Ok(());
        }

        let indexer = ProjectIndexer::new();

        // Index the workspace if root path is set
        if let Some(ref root) = self.root_path {
            let root_path = PathBuf::from(root);
            if root_path.exists() {
                log::info!("Starting Smart mode indexing for: {}", root);
                match indexer.index_directory_with_progress(&root_path, notify) {
                    Ok(stats) => {
                        log::info!(
                            "Indexed {} files, {} symbols, {} imports",
                            stats.files_indexed,
                            stats.symbols_found,
                            stats.imports_found
                        );
                    }
                    Err(e) => {
                        log::warn!("Indexing error: {}", e);
                    }
                }

                // Index dependencies (lazy — runs after project files)
                log::info!("Indexing dependencies...");
                indexer.index_dependencies(&root_path);
            }
        }

        self.project_indexer = Some(Arc::new(indexer));
        self.mode = IntelligenceMode::Smart;
        Ok(())
    }

    /// Switch to Basic mode
    pub fn enable_basic_mode(&mut self) {
        self.project_indexer = None;
        self.mode = IntelligenceMode::Basic;
    }

    /// Check if Smart mode is active
    pub fn is_smart_mode(&self) -> bool {
        self.mode == IntelligenceMode::Smart
    }

    /// Get the project indexer (Smart mode only)
    pub fn get_indexer(&self) -> Option<&ProjectIndexer> {
        self.project_indexer.as_ref().map(|i| i.as_ref())
    }

    /// Open a document
    pub fn open_document(&mut self, uri: String, language_id: String, content: String) {
        let doc = Document::new(uri.clone(), language_id.clone(), content.clone());
        self.documents.insert(uri.clone(), doc);
        // Index TODOs
        self.todo_index.index_document(&uri, &content);

        // Parse and cache tree for incremental parsing + PSI construction
        if let Ok(lang_id) = language_id.parse::<logos_parser::LanguageId>() {
            let mut parser = self.parser.borrow_mut();
            if parser.set_language(lang_id).is_ok() {
                if let Ok(tree) = parser.parse(&content, None) {
                    // Build PSI eagerly from the parsed tree
                    let psi_file = logos_psi::builder::build_psi_file(
                        &tree, content.clone(), uri.clone(), language_id.clone(),
                    );
                    self.psi_files.insert(uri.clone(), psi_file);

                    self.cached_trees.insert(uri.clone(), tree);
                }
            }
        }

        // Re-index in Smart mode
        if let Some(ref indexer) = self.project_indexer {
            if let Some(path) = uri_to_path(&uri) {
                let _ = indexer.reindex_file(&path);
            }
        }

        // Forward to external LSP
        self.lsp_proxy.borrow_mut().forward_did_open(&language_id, &uri, &content);
    }

    /// Update a document
    pub fn update_document(&mut self, uri: &str, content: String) {
        let language_id = self.documents.get(uri).map(|d| d.language_id.clone());

        if let Some(doc) = self.documents.get_mut(uri) {
            doc.set_content(content.clone());
        }
        // Re-index TODOs
        self.todo_index.index_document(uri, &content);

        // Incremental parse: use old tree for faster re-parsing + rebuild PSI
        if let Some(lang_str) = &language_id {
            if let Ok(lang_id) = lang_str.parse::<logos_parser::LanguageId>() {
                let old_tree = self.cached_trees.remove(uri);
                let mut parser = self.parser.borrow_mut();
                if parser.set_language(lang_id).is_ok() {
                    if let Ok(new_tree) = parser.parse(&content, old_tree.as_ref()) {
                        // Rebuild PSI from updated tree
                        let psi_file = logos_psi::builder::build_psi_file(
                            &new_tree, content.clone(), uri.to_string(), lang_str.clone(),
                        );
                        self.psi_files.insert(uri.to_string(), psi_file);

                        self.cached_trees.insert(uri.to_string(), new_tree);
                    }
                }
            }
        }

        // Debounced incremental re-index in Smart mode
        if self.project_indexer.is_some() {
            if let Some(last) = self.last_change_instant {
                if last.elapsed() > std::time::Duration::from_millis(500) {
                    self.flush_pending_changes();
                }
            }
            self.incremental_indexer.document_changed(uri);
            self.last_change_instant = Some(std::time::Instant::now());
        }

        // Forward to external LSP
        if let Some(lang) = language_id {
            self.lsp_proxy.borrow_mut().forward_did_change(&lang, uri, &content);
        }
    }

    /// Close a document
    pub fn close_document(&mut self, uri: &str) {
        // Get language_id before removing
        let language_id = self.documents.get(uri).map(|d| d.language_id.clone());

        self.documents.remove(uri);
        self.cached_trees.remove(uri);
        self.psi_files.remove(uri);
        self.symbol_index.remove_document(uri);
        self.todo_index.remove_document(uri);

        if self.project_indexer.is_some() {
            self.incremental_indexer.document_closed(uri);
            self.flush_pending_changes();
        }

        // Forward to external LSP
        if let Some(lang) = language_id {
            self.lsp_proxy.borrow_mut().forward_did_close(&lang, uri);
        }
    }

    /// Flush all pending incremental changes to the project index
    pub fn flush_pending_changes(&mut self) {
        let (modified, deleted) = self.incremental_indexer.take_changes();
        if let Some(ref indexer) = self.project_indexer {
            for uri in &deleted {
                indexer.index.remove_file(uri);
            }
            for uri in &modified {
                if let Some(path) = uri_to_path(uri) {
                    let _ = indexer.reindex_file(&path);
                }
            }
        }
        self.last_change_instant = None;
    }

    /// Get a document by URI
    pub fn get_document(&self, uri: &str) -> Option<&Document> {
        self.documents.get(uri)
    }

    /// Get the PSI file for a document
    pub fn get_psi_file(&self, uri: &str) -> Option<&PsiFile> {
        self.psi_files.get(uri)
    }
}

impl Default for State {
    fn default() -> Self {
        Self::new()
    }
}

/// Convert a file URI to a path
fn uri_to_path(uri: &str) -> Option<PathBuf> {
    uri.strip_prefix("file://").map(PathBuf::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_incremental_batching() {
        let mut state = State::new();
        state.incremental_indexer.document_changed("file:///a.rs");
        state.incremental_indexer.document_changed("file:///b.rs");
        state.incremental_indexer.document_changed("file:///c.rs");
        state.incremental_indexer.document_changed("file:///d.rs");
        state.incremental_indexer.document_changed("file:///e.rs");
        assert!(state.incremental_indexer.has_pending_changes());
        let (modified, deleted) = state.incremental_indexer.take_changes();
        assert_eq!(modified.len(), 5);
        assert!(deleted.is_empty());
        assert!(!state.incremental_indexer.has_pending_changes());
    }
}
