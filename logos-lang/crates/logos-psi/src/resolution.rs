//! Symbol resolution — resolves names to their definitions

use std::collections::HashMap;
use crate::scope::{ScopeTree, ScopeId, SymbolId};

/// Cached symbol resolver
pub struct SymbolResolver {
    /// Resolution cache: (scope_id, name) → resolved symbol ID
    cache: HashMap<(ScopeId, String), Option<SymbolId>>,
}

impl SymbolResolver {
    pub fn new() -> Self {
        Self {
            cache: HashMap::new(),
        }
    }

    /// Resolve a symbol name starting from the given scope.
    /// Results are cached for subsequent lookups.
    pub fn resolve(
        &mut self,
        name: &str,
        scope_id: ScopeId,
        scope_tree: &ScopeTree,
    ) -> Option<SymbolId> {
        let key = (scope_id, name.to_string());

        if let Some(cached) = self.cache.get(&key) {
            return *cached;
        }

        let result = scope_tree.resolve(name, scope_id);
        self.cache.insert(key, result);
        result
    }

    /// Invalidate cache entries for scopes overlapping the given range.
    /// Called after incremental PSI updates.
    pub fn invalidate_scope(&mut self, scope_id: ScopeId) {
        self.cache.retain(|(sid, _), _| *sid != scope_id);
    }

    /// Invalidate all cache entries
    pub fn invalidate_all(&mut self) {
        self.cache.clear();
    }

    /// Get cache statistics
    pub fn cache_size(&self) -> usize {
        self.cache.len()
    }
}

impl Default for SymbolResolver {
    fn default() -> Self {
        Self::new()
    }
}
