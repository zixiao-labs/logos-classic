//! Scope tree — tracks lexical scopes and symbol declarations

use std::collections::HashMap;
use logos_core::Range;

/// Unique scope identifier
pub type ScopeId = usize;

/// Unique symbol identifier (file-local)
pub type SymbolId = usize;

/// A lexical scope containing symbol declarations
#[derive(Debug)]
pub struct Scope {
    /// Unique ID
    pub id: ScopeId,
    /// Range of this scope in source
    pub range: Range,
    /// Symbols declared in this scope (name → symbol ID)
    pub symbols: HashMap<String, SymbolId>,
    /// Imported symbols (name → source URI)
    pub imports: HashMap<String, String>,
    /// Parent scope (None for file-level scope)
    pub parent: Option<ScopeId>,
    /// Child scopes
    pub children: Vec<ScopeId>,
}

impl Scope {
    pub fn new(id: ScopeId, range: Range, parent: Option<ScopeId>) -> Self {
        Self {
            id,
            range,
            symbols: HashMap::new(),
            imports: HashMap::new(),
            parent,
            children: Vec::new(),
        }
    }

    /// Declare a symbol in this scope
    pub fn declare(&mut self, name: String, symbol_id: SymbolId) {
        self.symbols.insert(name, symbol_id);
    }

    /// Register an imported name in this scope (for cross-file resolution)
    pub fn declare_import(&mut self, name: String, source_uri: String) {
        self.imports.insert(name, source_uri);
    }

    /// Look up a symbol by name in this scope only (not parent scopes)
    pub fn lookup_local(&self, name: &str) -> Option<SymbolId> {
        self.symbols.get(name).copied()
    }

    /// Check if a name is an import in this scope
    pub fn is_import(&self, name: &str) -> bool {
        self.imports.contains_key(name)
    }
}

/// Tree of lexical scopes for a file
#[derive(Debug)]
pub struct ScopeTree {
    /// All scopes, indexed by ScopeId
    pub scopes: Vec<Scope>,
}

impl ScopeTree {
    pub fn new() -> Self {
        Self { scopes: Vec::new() }
    }

    /// Create a new scope and return its ID
    pub fn create_scope(&mut self, range: Range, parent: Option<ScopeId>) -> ScopeId {
        let id = self.scopes.len();
        let scope = Scope::new(id, range, parent);
        self.scopes.push(scope);

        // Register as child of parent
        if let Some(parent_id) = parent {
            if let Some(parent_scope) = self.scopes.get_mut(parent_id) {
                parent_scope.children.push(id);
            }
        }

        id
    }

    /// Get a scope by ID
    pub fn get(&self, id: ScopeId) -> Option<&Scope> {
        self.scopes.get(id)
    }

    /// Get a mutable scope by ID
    pub fn get_mut(&mut self, id: ScopeId) -> Option<&mut Scope> {
        self.scopes.get_mut(id)
    }

    /// Find the innermost scope containing the given position
    pub fn scope_at(&self, line: u32, column: u32) -> Option<ScopeId> {
        let mut best: Option<ScopeId> = None;
        let mut best_size = u64::MAX;

        for scope in &self.scopes {
            let s = &scope.range.start;
            let e = &scope.range.end;

            // Check if position is within scope range
            let within = (line > s.line || (line == s.line && column >= s.column))
                && (line < e.line || (line == e.line && column <= e.column));

            if within {
                // Prefer narrower (more specific) scope
                let size = ((e.line as u64 - s.line as u64) << 32)
                    + (e.column as u64).saturating_sub(s.column as u64);
                if size < best_size {
                    best_size = size;
                    best = Some(scope.id);
                }
            }
        }

        best
    }

    /// Resolve a symbol name by walking up the scope chain
    pub fn resolve(&self, name: &str, start_scope: ScopeId) -> Option<SymbolId> {
        let mut current = Some(start_scope);
        while let Some(scope_id) = current {
            if let Some(scope) = self.get(scope_id) {
                if let Some(sym) = scope.lookup_local(name) {
                    return Some(sym);
                }
                current = scope.parent;
            } else {
                break;
            }
        }
        None
    }

    /// Collect all visible symbols from a scope (walking up to root)
    pub fn visible_symbols(&self, scope_id: ScopeId) -> Vec<(String, SymbolId)> {
        let mut result = Vec::new();
        let mut seen = std::collections::HashSet::new();
        let mut current = Some(scope_id);

        while let Some(id) = current {
            if let Some(scope) = self.get(id) {
                for (name, sym_id) in &scope.symbols {
                    if seen.insert(name.clone()) {
                        result.push((name.clone(), *sym_id));
                    }
                }
                current = scope.parent;
            } else {
                break;
            }
        }

        result
    }
}

impl Default for ScopeTree {
    fn default() -> Self {
        Self::new()
    }
}
