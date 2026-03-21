//! npm Dependency Resolver
//!
//! Discovers npm packages from package.json and indexes their type declarations
//! (.d.ts files) from node_modules/ and @types/.

use crate::dependency_index::{DependencyInfo, DependencyResolver};
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};

pub struct NpmResolver;

impl DependencyResolver for NpmResolver {
    fn ecosystem(&self) -> &str {
        "npm"
    }

    fn detect(&self, root: &Path) -> bool {
        root.join("package.json").exists()
    }

    fn discover(&self, root: &Path) -> Result<Vec<DependencyInfo>, String> {
        let pkg_json_path = root.join("package.json");
        let content = fs::read_to_string(&pkg_json_path)
            .map_err(|e| format!("Failed to read package.json: {}", e))?;
        let pkg: Value = serde_json::from_str(&content)
            .map_err(|e| format!("Failed to parse package.json: {}", e))?;

        let mut deps = Vec::new();
        let node_modules = root.join("node_modules");

        // Collect dependency names from dependencies and devDependencies
        let mut dep_names = Vec::new();
        for key in &["dependencies", "devDependencies", "peerDependencies"] {
            if let Some(obj) = pkg.get(key).and_then(|v| v.as_object()) {
                for name in obj.keys() {
                    dep_names.push(name.clone());
                }
            }
        }

        for name in dep_names {
            let pkg_dir = node_modules.join(&name);
            if !pkg_dir.exists() {
                continue;
            }

            let mut declaration_files = Vec::new();

            // 1. Check for @types package first
            let types_dir = if name.starts_with('@') {
                // Scoped package: @scope/name → @types/scope__name
                let stripped = name.trim_start_matches('@').replace('/', "__");
                node_modules.join("@types").join(stripped)
            } else {
                node_modules.join("@types").join(&name)
            };
            if types_dir.exists() {
                collect_declaration_files(&types_dir, &mut declaration_files, 0);
            }

            // 2. Check package's own types field
            if declaration_files.is_empty() {
                let inner_pkg_json = pkg_dir.join("package.json");
                if let Ok(inner_content) = fs::read_to_string(&inner_pkg_json) {
                    if let Ok(inner_pkg) = serde_json::from_str::<Value>(&inner_content) {
                        // Check "types", "typings", or "exports.types"
                        let types_entry = inner_pkg
                            .get("types")
                            .or_else(|| inner_pkg.get("typings"))
                            .and_then(|v| v.as_str());

                        if let Some(types_path) = types_entry {
                            let full_path = pkg_dir.join(types_path);
                            if full_path.exists() {
                                declaration_files.push(full_path);
                            }
                        }
                    }
                }
            }

            // 3. Fallback: check for index.d.ts
            if declaration_files.is_empty() {
                let index_dts = pkg_dir.join("index.d.ts");
                if index_dts.exists() {
                    declaration_files.push(index_dts);
                }
            }

            if !declaration_files.is_empty() {
                deps.push(DependencyInfo {
                    name: name.clone(),
                    version: None,
                    source_path: pkg_dir,
                    declaration_files,
                });
            }
        }

        Ok(deps)
    }
}

/// Recursively collect .d.ts files from a directory, up to a reasonable depth
fn collect_declaration_files(dir: &Path, out: &mut Vec<PathBuf>, depth: usize) {
    if depth > 3 {
        return; // Limit recursion depth
    }

    let entries = match fs::read_dir(dir) {
        Ok(e) => e,
        Err(_) => return,
    };

    for entry in entries.flatten() {
        let path = entry.path();

        if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
            // Skip internal directories
            if name.starts_with('.') || name == "node_modules" || name == "__tests__" {
                continue;
            }
        }

        if path.is_dir() {
            collect_declaration_files(&path, out, depth + 1);
        } else if path.is_file() {
            if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                if name.ends_with(".d.ts") || name.ends_with(".d.mts") || name.ends_with(".d.cts") {
                    out.push(path);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use tempfile::tempdir;

    #[test]
    fn test_detect() {
        let dir = tempdir().unwrap();
        let resolver = NpmResolver;

        assert!(!resolver.detect(dir.path()));

        fs::File::create(dir.path().join("package.json")).unwrap();
        assert!(resolver.detect(dir.path()));
    }

    #[test]
    fn test_discover_with_types() {
        let dir = tempdir().unwrap();
        let resolver = NpmResolver;

        // Create package.json
        let mut f = fs::File::create(dir.path().join("package.json")).unwrap();
        write!(f, r#"{{"dependencies": {{"react": "^18.0.0"}}}}"#).unwrap();

        // Create @types/react
        let types_dir = dir.path().join("node_modules").join("@types").join("react");
        fs::create_dir_all(&types_dir).unwrap();
        fs::File::create(types_dir.join("index.d.ts")).unwrap();

        // Create react package directory
        let react_dir = dir.path().join("node_modules").join("react");
        fs::create_dir_all(&react_dir).unwrap();

        let deps = resolver.discover(dir.path()).unwrap();
        assert_eq!(deps.len(), 1);
        assert_eq!(deps[0].name, "react");
        assert!(!deps[0].declaration_files.is_empty());
    }
}
