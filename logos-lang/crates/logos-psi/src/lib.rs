//! logos-psi — Program Structure Interface
//!
//! Dual-layer tree architecture inspired by JetBrains PSI:
//! - **AST layer**: tree-sitter parse tree, mapped to text ranges
//! - **PSI layer**: semantic nodes built on AST, with symbol resolution,
//!   scope trees, incremental updates, and editor binding
//!
//! Key differences from traditional AST:
//! - Symbol resolution (variables resolve to their definitions)
//! - Incremental updates (only re-parse/rebuild changed regions)
//! - Bidirectional editor binding (edits ↔ PSI mutations)
//! - Code inspections via Visitor pattern

pub mod element;
pub mod file;
pub mod scope;
pub mod resolution;
pub mod visitor;
pub mod builder;
pub mod inspection;
pub mod reference;
pub mod python;
pub mod rust_lang;

pub use element::{PsiElement, PsiNode, PsiElementKind};
pub use file::PsiFile;
pub use scope::{Scope, ScopeTree, ScopeId};
pub use resolution::SymbolResolver;
pub use visitor::{PsiElementVisitor, VisitAction};
pub use inspection::{PsiInspection, InspectionResult, InspectionSeverity, QuickFix};
pub use reference::PsiReference;
