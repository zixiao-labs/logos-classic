//! PSI Element — core trait and types for semantic tree nodes

use logos_core::Range;

/// Unique identifier for a PSI element within a file
pub type PsiElementId = usize;

/// Kind of PSI element (language-agnostic categories)
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum PsiElementKind {
    File,
    Function,
    Method,
    Class,
    Struct,
    Interface,
    Enum,
    Variable,
    Parameter,
    Field,
    Import,
    Export,
    Block,
    Statement,
    Expression,
    TypeAnnotation,
    Comment,
    Reference,
    Literal,
    Operator,
    /// Unknown or language-specific node
    Other,
}

/// A concrete PSI node in the tree
#[derive(Debug)]
pub struct PsiNode {
    /// Unique ID within the file
    pub id: PsiElementId,
    /// Semantic kind
    pub kind: PsiElementKind,
    /// Text range in the source file
    pub range: Range,
    /// Name of the element (for named declarations)
    pub name: Option<String>,
    /// Parent node ID
    pub parent: Option<PsiElementId>,
    /// Child node IDs
    pub children: Vec<PsiElementId>,
    /// Whether this node has been lazily resolved (children populated)
    pub resolved: bool,
    /// Tree-sitter node kind string (for language-specific dispatch)
    pub ts_kind: String,
    /// Type information (lazily resolved)
    pub type_info: Option<String>,
}

impl PsiNode {
    /// Create a new PSI node
    pub fn new(
        id: PsiElementId,
        kind: PsiElementKind,
        range: Range,
        ts_kind: String,
    ) -> Self {
        Self {
            id,
            kind,
            range,
            name: None,
            parent: None,
            children: Vec::new(),
            resolved: false,
            ts_kind,
            type_info: None,
        }
    }

    /// Check if this node contains the given offset
    pub fn contains_offset(&self, line: u32, column: u32) -> bool {
        let start = &self.range.start;
        let end = &self.range.end;

        if line < start.line || line > end.line {
            return false;
        }
        if line == start.line && column < start.column {
            return false;
        }
        if line == end.line && column > end.column {
            return false;
        }
        true
    }
}

/// Core PSI element trait — implemented by PsiNode and language-specific wrappers
pub trait PsiElement: Send + Sync {
    /// Get the text range of this element
    fn text_range(&self) -> Range;

    /// Get the semantic kind
    fn kind(&self) -> PsiElementKind;

    /// Get the tree-sitter node kind
    fn ts_kind(&self) -> &str;

    /// Get the element name (for declarations)
    fn name(&self) -> Option<&str>;

    /// Get the parent element ID
    fn parent_id(&self) -> Option<PsiElementId>;

    /// Get child element IDs
    fn child_ids(&self) -> &[PsiElementId];

    /// Find first ancestor matching a predicate (bottom-up navigation)
    fn find_ancestor<'a>(
        &self,
        elements: &'a [PsiNode],
        pred: &dyn Fn(&PsiNode) -> bool,
    ) -> Option<&'a PsiNode> {
        let mut current_id = self.parent_id();
        while let Some(id) = current_id {
            if let Some(node) = elements.get(id) {
                if pred(node) {
                    return Some(node);
                }
                current_id = node.parent;
            } else {
                break;
            }
        }
        None
    }
}

impl PsiElement for PsiNode {
    fn text_range(&self) -> Range { self.range }
    fn kind(&self) -> PsiElementKind { self.kind }
    fn ts_kind(&self) -> &str { &self.ts_kind }
    fn name(&self) -> Option<&str> { self.name.as_deref() }
    fn parent_id(&self) -> Option<PsiElementId> { self.parent }
    fn child_ids(&self) -> &[PsiElementId] { &self.children }
}
