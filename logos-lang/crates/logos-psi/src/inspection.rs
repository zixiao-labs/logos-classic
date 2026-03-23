//! Code Inspection Framework
//!
//! PSI-based code inspections modeled after JetBrains' Inspection system.
//! Inspections analyze PSI trees and report problems with optional quick-fixes.

use logos_core::Range;

/// Severity level for inspection results
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InspectionSeverity {
    Error,
    Warning,
    Info,
    Hint,
}

/// A text edit produced by a quick-fix
#[derive(Debug, Clone)]
pub struct TextEdit {
    pub range: Range,
    pub new_text: String,
}

/// A quick-fix that can be applied to resolve an inspection finding
pub trait QuickFix: Send + Sync {
    /// Human-readable name of the fix
    fn name(&self) -> &str;

    /// Description of what the fix does
    fn description(&self) -> &str;

    /// Compute the text edits needed to apply this fix
    fn compute_edits(&self) -> Vec<TextEdit>;
}

/// Result from running an inspection
pub struct InspectionResult {
    /// Location of the problem
    pub range: Range,
    /// Human-readable problem description
    pub message: String,
    /// Severity
    pub severity: InspectionSeverity,
    /// Diagnostic code (for filtering/suppression)
    pub code: String,
    /// Optional quick-fix
    pub fix: Option<Box<dyn QuickFix>>,
}

impl InspectionResult {
    pub fn new(range: Range, message: String, severity: InspectionSeverity, code: String) -> Self {
        Self {
            range,
            message,
            severity,
            code,
            fix: None,
        }
    }

    pub fn with_fix(mut self, fix: Box<dyn QuickFix>) -> Self {
        self.fix = Some(fix);
        self
    }
}

/// Base trait for PSI-based code inspections
///
/// Implement this trait to create custom inspections.
/// Inspections are run against PsiFile instances and produce InspectionResults.
pub trait PsiInspection: Send + Sync {
    /// Unique identifier for this inspection
    fn id(&self) -> &str;

    /// Human-readable name
    fn name(&self) -> &str;

    /// Default severity
    fn severity(&self) -> InspectionSeverity;

    /// Run the inspection against a PSI file
    fn inspect(&self, file: &crate::file::PsiFile) -> Vec<InspectionResult>;
}

// ==================== Built-in Inspections ====================

/// Unused variable inspection
pub struct UnusedVariableInspection;

impl PsiInspection for UnusedVariableInspection {
    fn id(&self) -> &str { "unused-variable" }
    fn name(&self) -> &str { "Unused variable" }
    fn severity(&self) -> InspectionSeverity { InspectionSeverity::Warning }

    fn inspect(&self, file: &crate::file::PsiFile) -> Vec<InspectionResult> {
        use crate::element::PsiElementKind;

        let mut results = Vec::new();

        // Find all variable declarations
        for element in &file.elements {
            if element.kind != PsiElementKind::Variable {
                continue;
            }
            let name = match &element.name {
                Some(n) => n,
                None => continue,
            };

            // Skip underscore-prefixed variables (conventional "unused" marker)
            if name.starts_with('_') {
                continue;
            }

            // Check if any reference resolves to this variable's symbol ID
            let is_used = file.references.iter().any(|r| {
                r.resolved_to == Some(element.id) && r.element_id != element.id
            });

            if !is_used {
                results.push(InspectionResult::new(
                    element.range,
                    format!("Variable '{}' is declared but never used", name),
                    InspectionSeverity::Warning,
                    "unused-variable".to_string(),
                ));
            }
        }

        results
    }
}

/// Unresolved reference inspection
pub struct UnresolvedReferenceInspection;

impl PsiInspection for UnresolvedReferenceInspection {
    fn id(&self) -> &str { "unresolved-reference" }
    fn name(&self) -> &str { "Unresolved reference" }
    fn severity(&self) -> InspectionSeverity { InspectionSeverity::Error }

    fn inspect(&self, file: &crate::file::PsiFile) -> Vec<InspectionResult> {
        let mut results = Vec::new();

        for reference in &file.references {
            if reference.soft {
                continue; // Soft references are not errors
            }
            if reference.resolved_to.is_none() {
                if let Some(element) = file.elements.get(reference.element_id) {
                    results.push(InspectionResult::new(
                        element.range,
                        format!("Cannot resolve symbol '{}'", reference.name),
                        InspectionSeverity::Error,
                        "unresolved-reference".to_string(),
                    ));
                }
            }
        }

        results
    }
}
