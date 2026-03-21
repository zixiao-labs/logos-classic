//! Dependency Index
//!
//! Resolves and indexes external dependency types from package managers
//! (npm, Cargo, pip, Go modules) to provide completions and hover info
//! for imported library symbols.

use logos_core::SymbolKind;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use crate::adapter::LanguageAdapter;

/// Trait for ecosystem-specific dependency resolution
pub trait DependencyResolver: Send + Sync {
    /// Ecosystem name (e.g., "npm", "cargo", "pip", "go")
    fn ecosystem(&self) -> &str;

    /// Check if this resolver applies to the project at `root`
    fn detect(&self, root: &Path) -> bool;

    /// Discover dependencies and their source/declaration paths
    fn discover(&self, root: &Path) -> Result<Vec<DependencyInfo>, String>;
}

/// Information about a discovered dependency
#[derive(Debug, Clone)]
pub struct DependencyInfo {
    /// Package name (e.g., "react", "serde", "numpy")
    pub name: String,
    /// Version string if available
    pub version: Option<String>,
    /// Root directory of the package source/declarations
    pub source_path: PathBuf,
    /// Specific declaration/type files to index
    pub declaration_files: Vec<PathBuf>,
}

/// A symbol extracted from a dependency's public API
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DependencySymbol {
    /// Symbol name (e.g., "useState", "HashMap", "DataFrame")
    pub name: String,
    /// Fully qualified name (e.g., "react.useState")
    pub qualified_name: String,
    /// Symbol kind
    pub kind: SymbolKind,
    /// Package this symbol belongs to
    pub package: String,
    /// Type signature if available
    pub type_signature: Option<String>,
    /// Brief documentation
    pub documentation: Option<String>,
}

/// Index of all resolved dependency symbols
#[derive(Debug, Default, Clone, Serialize, Deserialize)]
pub struct DependencyIndex {
    /// Symbols grouped by package name
    pub packages: HashMap<String, Vec<DependencySymbol>>,
    /// Quick lookup: symbol name → list of (package_name, index_in_package)
    #[serde(skip)]
    pub name_lookup: HashMap<String, Vec<(String, usize)>>,
    /// When the index was last built (for cache invalidation)
    pub last_indexed: Option<u64>,
}

impl DependencyIndex {
    pub fn new() -> Self {
        Self::default()
    }

    /// Add symbols from a single dependency
    pub fn add_package(&mut self, package_name: &str, symbols: Vec<DependencySymbol>) {
        let pkg = package_name.to_string();
        for (i, sym) in symbols.iter().enumerate() {
            self.name_lookup
                .entry(sym.name.clone())
                .or_default()
                .push((pkg.clone(), i));
        }
        self.packages.insert(pkg, symbols);
    }

    /// Find symbols by exact name across all packages
    pub fn find_by_name(&self, name: &str) -> Vec<&DependencySymbol> {
        self.name_lookup
            .get(name)
            .map(|entries| {
                entries
                    .iter()
                    .filter_map(|(pkg, idx)| self.packages.get(pkg).and_then(|syms| syms.get(*idx)))
                    .collect()
            })
            .unwrap_or_default()
    }

    /// Find symbols by name prefix (for completions)
    pub fn find_by_prefix(&self, prefix: &str) -> Vec<&DependencySymbol> {
        let prefix_lower = prefix.to_lowercase();
        self.name_lookup
            .keys()
            .filter(|name| name.to_lowercase().starts_with(&prefix_lower))
            .flat_map(|name| {
                self.name_lookup[name]
                    .iter()
                    .filter_map(|(pkg, idx)| self.packages.get(pkg).and_then(|syms| syms.get(*idx)))
            })
            .collect()
    }

    /// Find all symbols from a specific package
    pub fn find_by_package(&self, package: &str) -> &[DependencySymbol] {
        self.packages.get(package).map(|v| v.as_slice()).unwrap_or(&[])
    }

    /// Check if a symbol name exists in any dependency
    pub fn contains(&self, name: &str) -> bool {
        self.name_lookup.contains_key(name)
    }

    /// Rebuild the name lookup index (e.g., after deserialization)
    pub fn rebuild_lookup(&mut self) {
        self.name_lookup.clear();
        for (pkg, symbols) in &self.packages {
            for (i, sym) in symbols.iter().enumerate() {
                self.name_lookup
                    .entry(sym.name.clone())
                    .or_default()
                    .push((pkg.clone(), i));
            }
        }
    }

    /// Total number of indexed symbols
    pub fn symbol_count(&self) -> usize {
        self.packages.values().map(|v| v.len()).sum()
    }

    /// Number of indexed packages
    pub fn package_count(&self) -> usize {
        self.packages.len()
    }
}

/// Index dependencies for a project using available resolvers and adapters
pub fn index_dependencies(
    root: &Path,
    resolvers: &[Box<dyn DependencyResolver>],
    adapters: &[Box<dyn LanguageAdapter>],
) -> DependencyIndex {
    let mut index = DependencyIndex::new();

    for resolver in resolvers {
        if !resolver.detect(root) {
            continue;
        }

        log::info!(
            "Indexing {} dependencies for {}",
            resolver.ecosystem(),
            root.display()
        );

        match resolver.discover(root) {
            Ok(deps) => {
                for dep in deps {
                    let symbols = index_single_dependency(&dep, adapters);
                    if !symbols.is_empty() {
                        log::debug!(
                            "  {} → {} symbols",
                            dep.name,
                            symbols.len()
                        );
                        index.add_package(&dep.name, symbols);
                    }
                }
            }
            Err(e) => {
                log::warn!(
                    "Failed to discover {} dependencies: {}",
                    resolver.ecosystem(),
                    e
                );
            }
        }
    }

    index.last_indexed = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .ok()
        .map(|d| d.as_secs());

    log::info!(
        "Dependency index: {} packages, {} symbols",
        index.package_count(),
        index.symbol_count()
    );

    index
}

/// Index a single dependency by parsing its declaration files
fn index_single_dependency(
    dep: &DependencyInfo,
    adapters: &[Box<dyn LanguageAdapter>],
) -> Vec<DependencySymbol> {
    let mut symbols = Vec::new();

    for file in &dep.declaration_files {
        let adapter = match adapters.iter().find(|a| a.can_handle(file)) {
            Some(a) => a,
            None => continue,
        };

        let content = match std::fs::read_to_string(file) {
            Ok(c) => c,
            Err(_) => continue,
        };

        let uri = format!("file://{}", file.display());
        let result = adapter.analyze(&uri, &content);

        // Only index exported symbols (public API)
        for sym in &result.symbols {
            if sym.exported {
                symbols.push(DependencySymbol {
                    name: sym.name.clone(),
                    qualified_name: format!("{}.{}", dep.name, sym.name),
                    kind: sym.kind,
                    package: dep.name.clone(),
                    type_signature: sym.type_info.as_ref().map(|t| t.type_expr.clone()),
                    documentation: sym.documentation.clone(),
                });
            }
        }

        // Also index non-exported top-level symbols from .d.ts files
        // (declarations are implicitly exported in ambient contexts)
        if file.extension().is_some_and(|e| e == "ts")
            && file.to_string_lossy().contains(".d.")
        {
            for sym in &result.symbols {
                if !sym.exported
                    && sym.parent.is_none()
                    && !symbols.iter().any(|s| s.name == sym.name)
                {
                    symbols.push(DependencySymbol {
                        name: sym.name.clone(),
                        qualified_name: format!("{}.{}", dep.name, sym.name),
                        kind: sym.kind,
                        package: dep.name.clone(),
                        type_signature: sym.type_info.as_ref().map(|t| t.type_expr.clone()),
                        documentation: sym.documentation.clone(),
                    });
                }
            }
        }
    }

    symbols
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_dependency_index_basics() {
        let mut index = DependencyIndex::new();

        index.add_package(
            "react",
            vec![
                DependencySymbol {
                    name: "useState".to_string(),
                    qualified_name: "react.useState".to_string(),
                    kind: SymbolKind::Function,
                    package: "react".to_string(),
                    type_signature: Some("<T>(initial: T) => [T, (v: T) => void]".to_string()),
                    documentation: None,
                },
                DependencySymbol {
                    name: "useEffect".to_string(),
                    qualified_name: "react.useEffect".to_string(),
                    kind: SymbolKind::Function,
                    package: "react".to_string(),
                    type_signature: None,
                    documentation: None,
                },
            ],
        );

        assert_eq!(index.symbol_count(), 2);
        assert_eq!(index.package_count(), 1);
        assert!(index.contains("useState"));
        assert!(!index.contains("useCallback"));

        let results = index.find_by_name("useState");
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].package, "react");

        let prefix_results = index.find_by_prefix("use");
        assert_eq!(prefix_results.len(), 2);
    }

    #[test]
    fn test_rebuild_lookup() {
        let mut index = DependencyIndex::new();
        index.packages.insert(
            "test".to_string(),
            vec![DependencySymbol {
                name: "Foo".to_string(),
                qualified_name: "test.Foo".to_string(),
                kind: SymbolKind::Class,
                package: "test".to_string(),
                type_signature: None,
                documentation: None,
            }],
        );

        // Lookup should be empty before rebuild
        assert!(!index.contains("Foo"));

        index.rebuild_lookup();
        assert!(index.contains("Foo"));
    }
}
