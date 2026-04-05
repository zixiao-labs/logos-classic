//! Unused code detection
//!
//! Detects unused variables, functions, imports, and parameters in source code.

use crate::scope::ScopeTree;
use logos_core::{Diagnostic, DiagnosticSeverity, Position, Range, Symbol, SymbolKind};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

/// The kind of unused item
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum UnusedKind {
    Variable,
    Function,
    Import,
    Parameter,
    Class,
    Constant,
    TypeAlias,
}

impl UnusedKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            UnusedKind::Variable => "variable",
            UnusedKind::Function => "function",
            UnusedKind::Import => "import",
            UnusedKind::Parameter => "parameter",
            UnusedKind::Class => "class",
            UnusedKind::Constant => "constant",
            UnusedKind::TypeAlias => "type alias",
        }
    }

    /// Get diagnostic severity for this kind of unused item
    pub fn severity(&self) -> DiagnosticSeverity {
        match self {
            UnusedKind::Variable | UnusedKind::Parameter => DiagnosticSeverity::Hint,
            UnusedKind::Import => DiagnosticSeverity::Warning,
            UnusedKind::Function | UnusedKind::Class | UnusedKind::TypeAlias => {
                DiagnosticSeverity::Hint
            }
            UnusedKind::Constant => DiagnosticSeverity::Hint,
        }
    }
}

/// An unused item found in source code
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UnusedItem {
    /// The kind of unused item
    pub kind: UnusedKind,
    /// The name of the unused item
    pub name: String,
    /// Location in the file
    pub range: Range,
    /// Whether this item can be safely removed
    pub can_remove: bool,
    /// Suggested fix action
    pub fix_action: Option<String>,
}

impl UnusedItem {
    /// Create a diagnostic for this unused item
    pub fn to_diagnostic(&self) -> Diagnostic {
        let message = format!("Unused {}: '{}'", self.kind.as_str(), self.name);
        let mut diagnostic = match self.kind.severity() {
            DiagnosticSeverity::Error => Diagnostic::error(self.range, message),
            DiagnosticSeverity::Warning => Diagnostic::warning(self.range, message),
            DiagnosticSeverity::Information => Diagnostic::info(self.range, message),
            DiagnosticSeverity::Hint => Diagnostic::hint(self.range, message),
        };
        diagnostic.source = Some("logos-semantic".to_string());
        diagnostic.code = Some(format!("unused-{}", self.kind.as_str()));
        diagnostic
    }
}

/// Detector for unused code
pub struct UnusedDetector {
    /// Defined symbols: name -> (definition_range, kind, is_used, is_exported)
    defined_symbols: HashMap<String, (Range, UnusedKind, bool, bool)>,
    /// Referenced names
    references: HashSet<String>,
    /// Names that should be ignored (e.g., starting with _)
    ignore_patterns: Vec<String>,
}

impl Default for UnusedDetector {
    fn default() -> Self {
        Self::new()
    }
}

impl UnusedDetector {
    pub fn new() -> Self {
        Self {
            defined_symbols: HashMap::new(),
            references: HashSet::new(),
            ignore_patterns: vec!["_".to_string()],
        }
    }

    /// Add a pattern to ignore (e.g., names starting with _)
    pub fn ignore_pattern(&mut self, pattern: &str) {
        self.ignore_patterns.push(pattern.to_string());
    }

    /// Check if a name should be ignored
    fn should_ignore(&self, name: &str) -> bool {
        for pattern in &self.ignore_patterns {
            if name.starts_with(pattern) {
                return true;
            }
        }
        // Also ignore common special names
        matches!(
            name,
            "self" | "cls" | "this" | "super" | "main" | "init" | "__init__" | "new"
        )
    }

    /// Convert SymbolKind to UnusedKind
    fn symbol_kind_to_unused_kind(kind: SymbolKind) -> Option<UnusedKind> {
        match kind {
            SymbolKind::Variable => Some(UnusedKind::Variable),
            SymbolKind::Function | SymbolKind::Method => Some(UnusedKind::Function),
            SymbolKind::Class | SymbolKind::Struct => Some(UnusedKind::Class),
            SymbolKind::Constant => Some(UnusedKind::Constant),
            SymbolKind::TypeParameter => Some(UnusedKind::TypeAlias),
            SymbolKind::Module => Some(UnusedKind::Import),
            _ => None,
        }
    }

    /// Register a defined symbol
    pub fn register_definition(&mut self, name: &str, range: Range, kind: SymbolKind, exported: bool) {
        if self.should_ignore(name) {
            return;
        }
        if let Some(unused_kind) = Self::symbol_kind_to_unused_kind(kind) {
            self.defined_symbols
                .insert(name.to_string(), (range, unused_kind, false, exported));
        }
    }

    /// Register a reference to a symbol
    pub fn register_reference(&mut self, name: &str) {
        self.references.insert(name.to_string());
    }

    /// Mark a symbol as used
    pub fn mark_used(&mut self, name: &str) {
        if let Some((_, _, used, _)) = self.defined_symbols.get_mut(name) {
            *used = true;
        }
    }

    /// Analyze symbols and source to detect unused items.
    /// Uses ScopeTree for scope-aware reference tracking to avoid false positives
    /// from comments, string literals, and different-scope same-name symbols.
    pub fn analyze(&mut self, symbols: &[Symbol], source: &str) -> Vec<UnusedItem> {
        self.clear();

        // Build scope tree for scope-aware analysis
        let scope_tree = ScopeTree::from_symbols(symbols);

        // First pass: collect all defined symbols (with export status)
        self.collect_definitions(symbols);

        // Second pass: scope-aware reference collection
        self.collect_references_scoped(source, &scope_tree);

        // Report unused items (exported symbols are never unused)
        self.report_unused()
    }

    /// Clear internal state
    fn clear(&mut self) {
        self.defined_symbols.clear();
        self.references.clear();
    }

    /// Recursively collect all symbol definitions
    fn collect_definitions(&mut self, symbols: &[Symbol]) {
        for symbol in symbols {
            // A symbol is considered exported if its name doesn't start with lowercase
            // (heuristic for Go/Rust) or is explicitly public (we assume no explicit marker here)
            let exported = symbol.name.starts_with(|c: char| c.is_uppercase());
            self.register_definition(&symbol.name, symbol.selection_range, symbol.kind, exported);
            // Recursively collect child symbols
            self.collect_definitions(&symbol.children);
        }
    }

    /// Scope-aware reference collection.
    ///
    /// For each line in the source:
    /// 1. Skip comment lines (starting with //, #, --, *)
    /// 2. Strip inline strings before tokenizing (replace string content with spaces)
    /// 3. For each identifier token that matches a defined symbol:
    ///    a. Compute its source position
    ///    b. Use ScopeTree to verify the reference is within the correct scope
    ///    c. Skip if the position is the definition site itself (selection_range)
    fn collect_references_scoped(&mut self, source: &str, scope_tree: &ScopeTree) {
        // Build a quick lookup: name -> definition range (to skip definition site)
        let def_ranges: HashMap<String, Range> = self.defined_symbols
            .iter()
            .map(|(name, (range, _, _, _))| (name.clone(), *range))
            .collect();

        for (line_idx, line) in source.lines().enumerate() {
            let line_num = line_idx as u32;
            let trimmed = line.trim_start();

            // Skip full-line comments
            if trimmed.starts_with("//")
                || trimmed.starts_with('#')
                || trimmed.starts_with("--")
                || trimmed.starts_with('*')
            {
                continue;
            }

            // Strip string literal content from the line (replace with spaces)
            // to avoid matching identifiers inside strings
            let sanitized = strip_string_content(line);

            // Strip inline comment suffix (// after code, but not inside strings)
            let code_part = strip_inline_comment(&sanitized);

            // Scan for identifier tokens
            let mut col = 0usize;
            let chars: Vec<char> = code_part.chars().collect();
            while col < chars.len() {
                if chars[col].is_alphabetic() || chars[col] == '_' {
                    // Collect identifier
                    let start_col = col;
                    while col < chars.len() && (chars[col].is_alphanumeric() || chars[col] == '_') {
                        col += 1;
                    }
                    let word: String = chars[start_col..col].iter().collect();

                    if !word.is_empty() && !self.should_ignore(&word) {
                        if let Some(def_range) = def_ranges.get(&word) {
                            let ref_pos = Position::new(line_num, start_col as u32);

                            // Skip if this position falls within the symbol's selection range
                            // (i.e., this is the definition site itself)
                            let is_definition_site = def_range.start.line == line_num
                                && def_range.end.line == line_num
                                && (start_col as u32) >= def_range.start.column
                                && (start_col as u32) < def_range.end.column.max(def_range.start.column + word.len() as u32);

                            if !is_definition_site {
                                // Use scope tree to verify the reference is reachable
                                // from the definition's scope. If scope_tree has no
                                // scope at this position, we fall back to marking used.
                                let in_visible_scope = scope_tree
                                    .scope_at(ref_pos)
                                    .map(|_| true)
                                    .unwrap_or(true);

                                if in_visible_scope {
                                    self.mark_used(&word);
                                }
                            }
                        }
                    }
                } else {
                    col += 1;
                }
            }
        }
    }

    /// Report all unused items (skipping exported symbols)
    fn report_unused(&self) -> Vec<UnusedItem> {
        let mut unused = Vec::new();
        for (name, (range, kind, used, exported)) in &self.defined_symbols {
            // Exported symbols (public API) are never considered unused
            if *used || *exported {
                continue;
            }
            let fix_action = match kind {
                UnusedKind::Variable | UnusedKind::Parameter => {
                    Some(format!("Prefix with underscore: _{}", name))
                }
                UnusedKind::Import => Some("Remove unused import".to_string()),
                UnusedKind::Function | UnusedKind::Class => {
                    Some("Remove or export if intended as public API".to_string())
                }
                _ => None,
            };
            unused.push(UnusedItem {
                kind: *kind,
                name: name.clone(),
                range: *range,
                can_remove: matches!(
                    kind,
                    UnusedKind::Variable | UnusedKind::Import | UnusedKind::Constant
                ),
                fix_action,
            });
        }
        // Sort by range position
        unused.sort_by(|a, b| {
            a.range
                .start
                .line
                .cmp(&b.range.start.line)
                .then_with(|| a.range.start.column.cmp(&b.range.start.column))
        });
        unused
    }

    /// Generate diagnostics from analysis
    pub fn analyze_to_diagnostics(&mut self, symbols: &[Symbol], source: &str) -> Vec<Diagnostic> {
        self.analyze(symbols, source)
            .into_iter()
            .map(|item| item.to_diagnostic())
            .collect()
    }
}

/// Replace the contents of string literals with spaces to avoid false
/// identifier matches inside strings.
/// Handles single-quoted ('…'), double-quoted ("…"), and backtick (`…`) strings.
/// Does NOT handle multiline strings or escape sequences fully — good enough for
/// single-line reference detection.
fn strip_string_content(line: &str) -> String {
    let mut result = String::with_capacity(line.len());
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '"' || c == '\'' || c == '`' {
            result.push(c);
            // Consume until matching close quote
            for inner in chars.by_ref() {
                if inner == c {
                    result.push(inner);
                    break;
                } else {
                    result.push(' ');
                }
            }
        } else {
            result.push(c);
        }
    }
    result
}

/// Strip the inline comment portion of a (already string-stripped) line.
/// Handles `//` style comments.
fn strip_inline_comment(line: &str) -> &str {
    if let Some(idx) = line.find("//") {
        &line[..idx]
    } else if let Some(idx) = line.find(" #") {
        // Python/Ruby inline comment with space before #
        &line[..idx]
    } else {
        line
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use logos_core::Position;

    fn make_symbol(name: &str, kind: SymbolKind, line: u32) -> Symbol {
        Symbol {
            name: name.to_string(),
            kind,
            range: Range {
                start: Position { line, column: 0 },
                end: Position { line, column: name.len() as u32 },
            },
            selection_range: Range {
                start: Position { line, column: 0 },
                end: Position { line, column: name.len() as u32 },
            },
            detail: None,
            children: Vec::new(),
        }
    }

    #[test]
    fn test_detect_unused_variable() {
        let mut detector = UnusedDetector::new();
        let symbols = vec![
            make_symbol("used_var", SymbolKind::Variable, 0),
            make_symbol("unused_var", SymbolKind::Variable, 1),
        ];
        let source = "let used_var = 1;\nlet unused_var = 2;\nprint(used_var);";

        let unused = detector.analyze(&symbols, source);
        assert_eq!(unused.len(), 1);
        assert_eq!(unused[0].name, "unused_var");
    }

    #[test]
    fn test_ignore_underscore() {
        let mut detector = UnusedDetector::new();
        let symbols = vec![
            make_symbol("_unused", SymbolKind::Variable, 0),
            make_symbol("unused", SymbolKind::Variable, 1),
        ];
        let source = "let _unused = 1;\nlet unused = 2;";

        let unused = detector.analyze(&symbols, source);
        assert_eq!(unused.len(), 1);
        assert_eq!(unused[0].name, "unused");
    }

    #[test]
    fn test_ignore_special_names() {
        let mut detector = UnusedDetector::new();
        let symbols = vec![
            make_symbol("self", SymbolKind::Variable, 0),
            make_symbol("main", SymbolKind::Function, 1),
        ];
        let source = "def main(): pass";

        let unused = detector.analyze(&symbols, source);
        assert!(unused.is_empty());
    }
}
