//! PsiFile — root of the PSI tree for a single file

use logos_core::Range;
use tree_sitter::Tree;

use crate::element::{PsiNode, PsiElementId, PsiElementKind};
use crate::scope::{ScopeTree, ScopeId, SymbolId};
use crate::reference::PsiReferenceImpl;
use crate::visitor::{PsiElementVisitor, VisitAction};

/// The root PSI structure for a parsed file
pub struct PsiFile {
    /// The tree-sitter parse tree (AST layer)
    pub tree: Tree,
    /// Source text
    pub source: String,
    /// URI of the file
    pub uri: String,
    /// Language identifier
    pub language_id: String,
    /// All PSI nodes (indexed by PsiElementId)
    pub elements: Vec<PsiNode>,
    /// Scope tree for symbol resolution
    pub scope_tree: ScopeTree,
    /// References (usage → definition links)
    pub references: Vec<PsiReferenceImpl>,
}

impl PsiFile {
    /// Create a new empty PsiFile
    pub fn new(tree: Tree, source: String, uri: String, language_id: String) -> Self {
        Self {
            tree,
            source,
            uri,
            language_id,
            elements: Vec::new(),
            scope_tree: ScopeTree::new(),
            references: Vec::new(),
        }
    }

    /// Get a PSI node by ID
    pub fn get_element(&self, id: PsiElementId) -> Option<&PsiNode> {
        self.elements.get(id)
    }

    /// Get a mutable PSI node by ID
    pub fn get_element_mut(&mut self, id: PsiElementId) -> Option<&mut PsiNode> {
        self.elements.get_mut(id)
    }

    // ==================== Top-down navigation ====================

    /// Visit all elements using the Visitor pattern (top-down traversal)
    pub fn accept_visitor(&self, visitor: &mut dyn PsiElementVisitor) {
        if self.elements.is_empty() {
            return;
        }
        self.visit_recursive(0, visitor);
    }

    fn visit_recursive(&self, id: PsiElementId, visitor: &mut dyn PsiElementVisitor) {
        let node = match self.elements.get(id) {
            Some(n) => n,
            None => return,
        };

        let action = visitor.visit_element(node);
        match action {
            VisitAction::Stop => return,
            VisitAction::SkipChildren => return,
            VisitAction::Continue => {}
        }

        // Visit children
        let children: Vec<PsiElementId> = node.children.clone();
        for child_id in children {
            self.visit_recursive(child_id, visitor);
        }
    }

    /// Collect all elements matching a predicate (top-down)
    pub fn collect_elements(&self, pred: &dyn Fn(&PsiNode) -> bool) -> Vec<&PsiNode> {
        self.elements.iter().filter(|e| pred(e)).collect()
    }

    /// Collect all elements of a specific kind
    pub fn elements_of_kind(&self, kind: PsiElementKind) -> Vec<&PsiNode> {
        self.collect_elements(&|e| e.kind == kind)
    }

    // ==================== Bottom-up navigation ====================

    /// Find the innermost PSI element at a given position (bottom-up entry point)
    pub fn element_at_offset(&self, line: u32, column: u32) -> Option<&PsiNode> {
        let mut best: Option<&PsiNode> = None;
        let mut best_size = u64::MAX;

        for node in &self.elements {
            if node.contains_offset(line, column) {
                let s = &node.range.start;
                let e = &node.range.end;
                let size = ((e.line as u64 - s.line as u64) << 32)
                    + (e.column as u64).saturating_sub(s.column as u64);
                if size < best_size {
                    best_size = size;
                    best = Some(node);
                }
            }
        }

        best
    }

    /// Find the enclosing scope at a position
    pub fn scope_at(&self, line: u32, column: u32) -> Option<ScopeId> {
        self.scope_tree.scope_at(line, column)
    }

    // ==================== Reference navigation ====================

    /// Resolve the symbol at the given position (go-to-definition)
    pub fn resolve_at_offset(&self, line: u32, column: u32) -> Option<SymbolId> {
        let scope = self.scope_tree.scope_at(line, column)?;
        let element = self.element_at_offset(line, column)?;

        // If the element is a reference, resolve it
        let name = element.name.as_deref()?;
        self.scope_tree.resolve(name, scope)
    }

    /// Find all references to a symbol within this file
    pub fn find_references(&self, symbol_id: SymbolId) -> Vec<&PsiNode> {
        self.references
            .iter()
            .filter(|r| r.resolved_to == Some(symbol_id))
            .filter_map(|r| self.elements.get(r.element_id))
            .collect()
    }

    /// Get all visible symbols at a position (for code completion)
    pub fn visible_symbols_at(&self, line: u32, column: u32) -> Vec<(String, SymbolId)> {
        match self.scope_tree.scope_at(line, column) {
            Some(scope_id) => self.scope_tree.visible_symbols(scope_id),
            None => Vec::new(),
        }
    }

    // ==================== Incremental updates ====================

    /// Get the text range that changed between old and new tree.
    /// Uses tree-sitter's `changed_ranges` for precise change detection.
    pub fn changed_ranges(&self, old_tree: &Tree) -> Vec<Range> {
        self.tree
            .changed_ranges(old_tree)
            .map(|r| {
                Range::from_coords(
                    r.start_point.row as u32,
                    r.start_point.column as u32,
                    r.end_point.row as u32,
                    r.end_point.column as u32,
                )
            })
            .collect()
    }
}

impl std::fmt::Debug for PsiFile {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PsiFile")
            .field("uri", &self.uri)
            .field("language_id", &self.language_id)
            .field("element_count", &self.elements.len())
            .field("scope_count", &self.scope_tree.scopes.len())
            .field("reference_count", &self.references.len())
            .finish()
    }
}
