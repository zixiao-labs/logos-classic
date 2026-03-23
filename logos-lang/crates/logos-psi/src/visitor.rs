//! Visitor pattern for top-down PSI tree traversal

use crate::element::PsiNode;

/// Action returned by visitor methods to control traversal
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VisitAction {
    /// Continue traversal (visit children)
    Continue,
    /// Skip children of this node
    SkipChildren,
    /// Stop traversal entirely
    Stop,
}

/// Visitor trait for traversing PSI elements (top-down navigation)
///
/// Implement specific `visit_*` methods for targeted traversal.
/// Default implementations delegate to `visit_element` and continue.
pub trait PsiElementVisitor {
    /// Visit any PSI element (called for every node)
    fn visit_element(&mut self, element: &PsiNode) -> VisitAction;
}

/// A collector visitor that gathers elements matching a predicate
pub struct CollectorVisitor<'a, F: Fn(&PsiNode) -> bool> {
    pred: F,
    pub collected: Vec<&'a PsiNode>,
}

impl<'a, F: Fn(&PsiNode) -> bool> CollectorVisitor<'a, F> {
    pub fn new(pred: F) -> Self {
        Self {
            pred,
            collected: Vec::new(),
        }
    }
}

// Note: CollectorVisitor can't directly implement PsiElementVisitor
// due to lifetime issues. Use PsiFile::collect_elements instead.

/// A counting visitor that counts elements matching a predicate
pub struct CountVisitor<F: Fn(&PsiNode) -> bool> {
    pred: F,
    pub count: usize,
}

impl<F: Fn(&PsiNode) -> bool> CountVisitor<F> {
    pub fn new(pred: F) -> Self {
        Self { pred, count: 0 }
    }
}

impl<F: Fn(&PsiNode) -> bool> PsiElementVisitor for CountVisitor<F> {
    fn visit_element(&mut self, element: &PsiNode) -> VisitAction {
        if (self.pred)(element) {
            self.count += 1;
        }
        VisitAction::Continue
    }
}
