//! Project Indexer
//!
//! Coordinates language adapters and the project index to index entire projects.

use crate::adapter::{AnalysisResult, LanguageAdapter};
use crate::c_adapter::CAdapter;
use crate::cpp_adapter::CppAdapter;
use crate::dep_cargo::CargoResolver;
use crate::dep_go::GoResolver;
use crate::dep_npm::NpmResolver;
use crate::dep_python::PythonResolver;
use crate::dependency_index::{self, DependencyIndex, DependencyResolver};
use crate::go_adapter::GoAdapter;
use crate::java_adapter::JavaAdapter;
use crate::python_adapter::PythonAdapter;
use crate::rust_adapter::RustAdapter;
use crate::symbol_table::{CallSite, CallType, ProjectIndex, SmartSymbol, SymbolId};
use crate::typescript_adapter::TypeScriptAdapter;
use logos_semantic::type_infer::{Type, TypeContext};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

/// Project indexer that coordinates language adapters
pub struct ProjectIndexer {
    /// The project index containing all indexed data
    pub index: Arc<ProjectIndex>,
    /// Available language adapters
    adapters: Vec<Box<dyn LanguageAdapter>>,
    /// Dependency index (lazily initialized)
    dep_index: Mutex<Option<DependencyIndex>>,
    /// Dependency resolvers
    dep_resolvers: Vec<Box<dyn DependencyResolver>>,
}

impl ProjectIndexer {
    pub fn new() -> Self {
        let mut indexer = Self {
            index: Arc::new(ProjectIndex::new()),
            adapters: Vec::new(),
            dep_index: Mutex::new(None),
            dep_resolvers: Vec::new(),
        };

        // Register built-in adapters
        if let Ok(ts_adapter) = TypeScriptAdapter::new() {
            indexer.register_adapter(Box::new(ts_adapter));
        }
        if let Ok(py_adapter) = PythonAdapter::new() {
            indexer.register_adapter(Box::new(py_adapter));
        }
        if let Ok(go_adapter) = GoAdapter::new() {
            indexer.register_adapter(Box::new(go_adapter));
        }
        if let Ok(rust_adapter) = RustAdapter::new() {
            indexer.register_adapter(Box::new(rust_adapter));
        }
        if let Ok(c_adapter) = CAdapter::new() {
            indexer.register_adapter(Box::new(c_adapter));
        }
        if let Ok(cpp_adapter) = CppAdapter::new() {
            indexer.register_adapter(Box::new(cpp_adapter));
        }
        if let Ok(java_adapter) = JavaAdapter::new() {
            indexer.register_adapter(Box::new(java_adapter));
        }

        // Register built-in dependency resolvers
        indexer.dep_resolvers.push(Box::new(NpmResolver));
        indexer.dep_resolvers.push(Box::new(CargoResolver));
        indexer.dep_resolvers.push(Box::new(PythonResolver));
        indexer.dep_resolvers.push(Box::new(GoResolver));

        indexer
    }

    /// Register a language adapter
    pub fn register_adapter(&mut self, adapter: Box<dyn LanguageAdapter>) {
        self.adapters.push(adapter);
    }

    /// Find an adapter for a file
    fn find_adapter(&self, path: &Path) -> Option<&dyn LanguageAdapter> {
        self.adapters
            .iter()
            .find(|a| a.can_handle(path))
            .map(|a| a.as_ref())
    }

    /// Index a single file
    pub fn index_file(&self, path: &Path) -> Result<AnalysisResult, String> {
        let adapter = self
            .find_adapter(path)
            .ok_or_else(|| format!("No adapter found for {:?}", path))?;

        let content = fs::read_to_string(path)
            .map_err(|e| format!("Failed to read file {:?}: {}", path, e))?;

        let uri = path_to_uri(path);
        let result = adapter.analyze(&uri, &content);

        // Build a TypeContext for this file from symbol type_info.
        // This allows hover and completion handlers to look up inferred types
        // for symbols that are referenced but defined elsewhere in the same scope.
        let mut file_type_ctx = TypeContext::new();
        for symbol in &result.symbols {
            if let Some(ref ti) = symbol.type_info {
                let ty = if ti.return_type.is_some() || !ti.param_types.is_empty() {
                    // Function type: encode as Class with signature string
                    let params: Vec<String> = ti.param_types.iter()
                        .map(|p| p.type_expr.clone())
                        .collect();
                    let ret = ti.return_type.as_ref()
                        .map(|r| r.type_expr.as_str())
                        .unwrap_or("void");
                    Type::Class(format!("({}) -> {}", params.join(", "), ret))
                } else if !ti.type_expr.is_empty() {
                    Type::Class(ti.type_expr.clone())
                } else {
                    Type::Unknown
                };
                file_type_ctx.bind(symbol.name.clone(), ty);
            }
        }
        self.index.type_contexts.insert(uri.clone(), file_type_ctx);

        // Add symbols to the index
        for symbol in &result.symbols {
            self.index.symbols.add_symbol(symbol.clone());
        }

        // Add call sites to call graph
        for call in &result.calls {
            if let Some(caller_scope) = result.symbols.iter().find(|s| {
                s.location.range.start.line <= call.location.start.line
                    && s.location.range.end.line >= call.location.end.line
            }) {
                // Try to resolve callee by name — first in same file, then project-wide
                let callee_id = self.resolve_callee(&call.callee_name, &call.qualified_name, &result.symbols);

                let call_site = CallSite {
                    caller: caller_scope.id,
                    callee: callee_id.unwrap_or(caller_scope.id),
                    location: crate::symbol_table::SymbolLocation {
                        uri: uri.clone(),
                        range: call.location,
                        selection_range: call.location,
                    },
                    call_type: if call.is_constructor {
                        CallType::Constructor
                    } else {
                        CallType::Direct
                    },
                };
                self.index.call_graph.add_call(call_site);
            }
        }

        // Add type relationships
        for relation in &result.type_relations {
            // Find the child symbol
            if let Some(child) = result
                .symbols
                .iter()
                .find(|s| s.name == relation.child_name)
            {
                // Find or create the parent symbol reference
                // In a full implementation, we'd resolve across files
                if let Some(parent) = result
                    .symbols
                    .iter()
                    .find(|s| s.name == relation.parent_name)
                {
                    if relation.is_implements {
                        self.index.type_hierarchy.add_implements(child.id, parent.id);
                    } else {
                        self.index.type_hierarchy.add_extends(child.id, parent.id);
                    }
                }
            }
        }

        // Add imports to dependency graph
        let file_path = path.to_path_buf();
        for import in &result.imports {
            if let Some(resolved) = adapter.resolve_import(path, &import.module_path) {
                self.index.dependencies.add_import(file_path.clone(), resolved);
            }
        }

        // Set exports
        let export_symbols: Vec<_> = result
            .symbols
            .iter()
            .filter(|s| s.exported)
            .map(|s| s.id)
            .collect();
        self.index.dependencies.set_exports(file_path, export_symbols);

        Ok(result)
    }

    /// Index a directory recursively
    pub fn index_directory(&self, dir: &Path) -> Result<IndexingStats, String> {
        self.index_directory_with_progress(dir, &mut |_| {})
    }

    /// Index a directory with progress reporting.
    /// Phase 1 (scanning): count indexable files.
    /// Phase 2 (indexing): index each file, calling progress_cb after each.
    pub fn index_directory_with_progress(
        &self,
        dir: &Path,
        progress_cb: &mut dyn FnMut(IndexingProgressEvent),
    ) -> Result<IndexingStats, String> {
        // Phase 1: scan to count files
        progress_cb(IndexingProgressEvent {
            phase: "scanning",
            current_file: dir.to_string_lossy().to_string(),
            processed_files: 0,
            total_files: 0,
            percentage: 0,
        });

        let mut file_list = Vec::new();
        self.collect_indexable_files(dir, &mut file_list)?;
        let total_files = file_list.len();

        // Phase 2: index each file
        let mut stats = IndexingStats::default();
        for (i, path) in file_list.iter().enumerate() {
            let file_display = path.to_string_lossy().to_string();
            let percentage = if total_files > 0 {
                ((i as u64 * 100) / total_files as u64) as u32
            } else {
                0
            };

            progress_cb(IndexingProgressEvent {
                phase: "indexing",
                current_file: file_display.clone(),
                processed_files: i,
                total_files,
                percentage,
            });

            match self.index_file(path) {
                Ok(result) => {
                    stats.files_indexed += 1;
                    stats.symbols_found += result.symbols.len();
                    stats.imports_found += result.imports.len();
                    stats.exports_found += result.exports.len();
                    stats.calls_found += result.calls.len();
                    stats.type_relations_found += result.type_relations.len();
                }
                Err(e) => {
                    stats.errors.push(format!("{}: {}", file_display, e));
                }
            }
        }

        // Done
        progress_cb(IndexingProgressEvent {
            phase: "ready",
            current_file: String::new(),
            processed_files: total_files,
            total_files,
            percentage: 100,
        });

        Ok(stats)
    }

    /// Recursively collect all indexable file paths
    fn collect_indexable_files(&self, dir: &Path, out: &mut Vec<PathBuf>) -> Result<(), String> {
        let entries = fs::read_dir(dir)
            .map_err(|e| format!("Failed to read directory {:?}: {}", dir, e))?;

        for entry in entries.flatten() {
            let path = entry.path();

            if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                if name.starts_with('.')
                    || name == "node_modules"
                    || name == "target"
                    || name == "dist"
                    || name == "build"
                    || name == "__pycache__"
                {
                    continue;
                }
            }

            if path.is_dir() {
                self.collect_indexable_files(&path, out)?;
            } else if path.is_file() && self.find_adapter(&path).is_some() {
                out.push(path);
            }
        }

        Ok(())
    }

    /// Re-index a single file (for incremental updates)
    pub fn reindex_file(&self, path: &Path) -> Result<AnalysisResult, String> {
        let uri = path_to_uri(path);

        // Remove old data for this file
        self.index.remove_file(&uri);

        // Re-index
        self.index_file(path)
    }

    /// Get the project index
    pub fn get_index(&self) -> Arc<ProjectIndex> {
        Arc::clone(&self.index)
    }

    /// Index dependencies for the workspace (lazy — call on first use)
    pub fn index_dependencies(&self, root: &Path) {
        let mut guard = self.dep_index.lock().unwrap_or_else(|e| e.into_inner());
        if guard.is_some() {
            return; // Already indexed
        }
        let index = dependency_index::index_dependencies(root, &self.dep_resolvers, &self.adapters);
        *guard = Some(index);
    }

    /// Get the dependency index (returns None if not yet indexed)
    pub fn get_dependency_index(&self) -> Option<DependencyIndex> {
        let guard = self.dep_index.lock().unwrap_or_else(|e| e.into_inner());
        guard.clone()
    }

    /// Check if a symbol name exists in dependencies
    pub fn is_dependency_symbol(&self, name: &str) -> bool {
        let guard = self.dep_index.lock().unwrap_or_else(|e| e.into_inner());
        guard.as_ref().is_some_and(|idx| idx.contains(name))
    }

    /// Resolve a callee name to a SymbolId.
    ///
    /// Resolution order:
    /// 1. Same-file symbol by simple name
    /// 2. Exact qualified-name lookup in symbol table
    /// 3. Qualified-name segment resolution: parse `a.b.c()` → resolve `a`'s
    ///    type from the file's TypeContext, then find method `b.c` on that type
    /// 4. Project-wide name search (prefers exported symbols)
    fn resolve_callee(
        &self,
        callee_name: &str,
        qualified_name: &Option<String>,
        file_symbols: &[SmartSymbol],
    ) -> Option<SymbolId> {
        // 1. Same-file: find by name among the symbols in this file
        if let Some(sym) = file_symbols.iter().find(|s| s.name == callee_name) {
            return Some(sym.id);
        }

        // 2. Exact qualified name lookup (project-wide)
        if let Some(ref qn) = qualified_name {
            if let Some(sym) = self.index.symbols.find_by_qualified_name(qn) {
                return Some(sym.id);
            }

            // 3. Segment-based resolution for dotted qualified names (e.g. "obj.method")
            //    Split on '.' and resolve the base object's type, then look for the method.
            if let Some(id) = self.resolve_qualified_segments(qn, file_symbols) {
                return Some(id);
            }
        }

        // 4. Project-wide by simple name — prefer exported match
        let candidates = self.index.symbols.find_by_name(callee_name);
        if let Some(sym) = candidates.iter().find(|s| s.exported) {
            return Some(sym.id);
        }
        candidates.first().map(|s| s.id)
    }

    /// Resolve a dotted qualified name like `foo.bar.baz` by:
    /// 1. Looking up the type of `foo` in the per-file TypeContext
    /// 2. Searching for a symbol whose qualified name begins with that type name
    ///    and ends with the remaining segments (`bar.baz`)
    fn resolve_qualified_segments(
        &self,
        qualified_name: &str,
        file_symbols: &[SmartSymbol],
    ) -> Option<SymbolId> {
        let segments: Vec<&str> = qualified_name.splitn(2, '.').collect();
        if segments.len() < 2 {
            return None;
        }
        let base_name = segments[0];
        let member_path = segments[1]; // everything after the first dot

        // Look up the base object's type.
        // First try file-level TypeContext (populated during indexing).
        let base_type_name: Option<String> = {
            // Find the base object's file URI from any file symbol
            let uri = file_symbols.first().map(|s| s.location.uri.as_str());
            uri.and_then(|u| self.index.get_type_for_symbol(u, base_name))
                .and_then(|ty| match ty {
                    Type::Class(name) => Some(name),
                    _ => None,
                })
                // Fallback: find a symbol with this name in the current file and use its type_info
                .or_else(|| {
                    file_symbols
                        .iter()
                        .find(|s| s.name == base_name)
                        .and_then(|s| s.type_info.as_ref())
                        .map(|ti| ti.type_expr.clone())
                })
        };

        if let Some(type_name) = base_type_name {
            // Build expected qualified name: "<TypeName>.<member_path>"
            let expected_qn = format!("{}.{}", type_name, member_path);
            if let Some(sym) = self.index.symbols.find_by_qualified_name(&expected_qn) {
                return Some(sym.id);
            }
            // Also try just the last segment as a method name on the type
            let last_segment = member_path.rsplit('.').next().unwrap_or(member_path);
            let candidates = self.index.symbols.find_by_name(last_segment);
            for sym in &candidates {
                if sym.qualified_name.starts_with(&type_name) {
                    return Some(sym.id);
                }
            }
        }

        None
    }

    /// Post-indexing pass: placeholder for future deferred call resolution.
    /// Currently, call resolution happens inline in index_file().
    pub fn resolve_calls_post_index(&self) {
        // Call resolution is now done during index_file() via resolve_callee().
        // A future improvement could store unresolved callee names and re-resolve
        // them here after all files are indexed (for forward references).
    }
}

impl Default for ProjectIndexer {
    fn default() -> Self {
        Self::new()
    }
}

/// Progress event emitted during indexing
#[derive(Debug, Clone)]
pub struct IndexingProgressEvent {
    /// Current phase: "scanning", "indexing", or "ready"
    pub phase: &'static str,
    /// File currently being processed (empty during scanning)
    pub current_file: String,
    /// Number of files processed so far
    pub processed_files: usize,
    /// Total files to process (0 during scanning until scan completes)
    pub total_files: usize,
    /// Percentage complete (0-100)
    pub percentage: u32,
}

/// Statistics from indexing
#[derive(Debug, Default)]
pub struct IndexingStats {
    pub files_indexed: usize,
    pub symbols_found: usize,
    pub imports_found: usize,
    pub exports_found: usize,
    pub calls_found: usize,
    pub type_relations_found: usize,
    pub errors: Vec<String>,
}

/// Convert a file path to a URI
fn path_to_uri(path: &Path) -> String {
    format!("file://{}", path.to_string_lossy())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use tempfile::tempdir;

    #[test]
    fn test_index_single_file() {
        let dir = tempdir().unwrap();
        let file_path = dir.path().join("test.ts");

        let mut file = fs::File::create(&file_path).unwrap();
        writeln!(
            file,
            r#"
export function greet(name: string): string {{
    return `Hello, ${{name}}!`;
}}

export class User {{
    constructor(public name: string) {{}}
}}
"#
        )
        .unwrap();

        let indexer = ProjectIndexer::new();
        let result = indexer.index_file(&file_path).unwrap();

        assert!(result.symbols.len() >= 2);
        assert!(result.exports.len() >= 2);
    }

    #[test]
    fn test_index_directory() {
        let dir = tempdir().unwrap();

        // Create some test files
        let file1 = dir.path().join("index.ts");
        fs::write(
            &file1,
            r#"
export { User } from './user';
export function main() { console.log('Hello'); }
"#,
        )
        .unwrap();

        let file2 = dir.path().join("user.ts");
        fs::write(
            &file2,
            r#"
export class User {
    name: string = '';
}
"#,
        )
        .unwrap();

        let indexer = ProjectIndexer::new();
        let stats = indexer.index_directory(dir.path()).unwrap();

        assert_eq!(stats.files_indexed, 2);
        assert!(stats.symbols_found >= 3);
    }
}
