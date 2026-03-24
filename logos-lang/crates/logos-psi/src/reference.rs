//! PSI References — links from usage sites to definitions

use crate::element::PsiElementId;
use crate::scope::SymbolId;

/// A reference from a usage site to its definition
pub trait PsiReference {
    /// Get the referencing element ID
    fn element_id(&self) -> PsiElementId;

    /// Resolve to the target symbol definition
    fn resolve(&self) -> Option<SymbolId>;

    /// Get all possible resolution candidates (for overloads)
    fn get_candidates(&self) -> Vec<SymbolId>;

    /// Whether this is a "soft" reference (unresolved is not an error)
    fn is_soft(&self) -> bool;
}

/// Concrete implementation of PsiReference
#[derive(Debug, Clone)]
pub struct PsiReferenceImpl {
    /// The PSI element ID that contains this reference
    pub element_id: PsiElementId,
    /// The name being referenced
    pub name: String,
    /// Resolved target symbol (None if unresolved)
    pub resolved_to: Option<SymbolId>,
    /// Alternative candidates
    pub candidates: Vec<SymbolId>,
    /// Whether unresolved is an error
    pub soft: bool,
}

impl PsiReferenceImpl {
    pub fn new(element_id: PsiElementId, name: String) -> Self {
        Self {
            element_id,
            name,
            resolved_to: None,
            candidates: Vec::new(),
            soft: false,
        }
    }

    /// Set as soft reference (unresolved is not an error)
    pub fn set_soft(mut self) -> Self {
        self.soft = true;
        self
    }
}

impl PsiReference for PsiReferenceImpl {
    fn element_id(&self) -> PsiElementId { self.element_id }
    fn resolve(&self) -> Option<SymbolId> { self.resolved_to }
    fn get_candidates(&self) -> Vec<SymbolId> { self.candidates.clone() }
    fn is_soft(&self) -> bool { self.soft }
}
