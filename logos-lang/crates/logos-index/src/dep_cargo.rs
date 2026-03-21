//! Cargo Dependency Resolver
//!
//! Discovers Rust crate dependencies from Cargo.toml and indexes their public API
//! by parsing source files in the local registry cache or workspace members.

use crate::dependency_index::{DependencyInfo, DependencyResolver};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

pub struct CargoResolver;

impl DependencyResolver for CargoResolver {
    fn ecosystem(&self) -> &str {
        "cargo"
    }

    fn detect(&self, root: &Path) -> bool {
        root.join("Cargo.toml").exists()
    }

    fn discover(&self, root: &Path) -> Result<Vec<DependencyInfo>, String> {
        let mut deps = Vec::new();

        // Try cargo metadata for full dependency resolution
        if let Ok(metadata_deps) = discover_via_cargo_metadata(root) {
            deps.extend(metadata_deps);
        } else {
            // Fallback: parse Cargo.toml directly
            deps.extend(discover_via_toml(root)?);
        }

        // Also discover workspace members as "local dependencies"
        deps.extend(discover_workspace_members(root)?);

        Ok(deps)
    }
}

/// Use `cargo metadata` for accurate dependency resolution
fn discover_via_cargo_metadata(root: &Path) -> Result<Vec<DependencyInfo>, String> {
    let output = Command::new("cargo")
        .args(["metadata", "--format-version", "1", "--no-deps"])
        .current_dir(root)
        .output()
        .map_err(|e| format!("Failed to run cargo metadata: {}", e))?;

    if !output.status.success() {
        return Err("cargo metadata failed".to_string());
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let metadata: serde_json::Value = serde_json::from_str(&stdout)
        .map_err(|e| format!("Failed to parse cargo metadata: {}", e))?;

    let mut deps = Vec::new();
    let workspace_root = metadata
        .get("workspace_root")
        .and_then(|v| v.as_str())
        .map(PathBuf::from);

    if let Some(packages) = metadata.get("packages").and_then(|v| v.as_array()) {
        for pkg in packages {
            let name = pkg.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let version = pkg.get("version").and_then(|v| v.as_str());
            let manifest_path = pkg
                .get("manifest_path")
                .and_then(|v| v.as_str())
                .map(PathBuf::from);

            if let Some(manifest) = manifest_path {
                let pkg_root = manifest.parent().unwrap_or(Path::new("."));

                // Skip the root package itself
                if let Some(ref ws_root) = workspace_root {
                    if pkg_root == ws_root.as_path() {
                        continue;
                    }
                }

                let mut declaration_files = Vec::new();
                let src_lib = pkg_root.join("src").join("lib.rs");
                if src_lib.exists() {
                    declaration_files.push(src_lib);
                }
                let src_main = pkg_root.join("src").join("main.rs");
                if src_main.exists() && declaration_files.is_empty() {
                    declaration_files.push(src_main);
                }

                if !declaration_files.is_empty() {
                    deps.push(DependencyInfo {
                        name: name.to_string(),
                        version: version.map(|v| v.to_string()),
                        source_path: pkg_root.to_path_buf(),
                        declaration_files,
                    });
                }
            }
        }
    }

    Ok(deps)
}

/// Fallback: parse Cargo.toml directly for dependency names
fn discover_via_toml(root: &Path) -> Result<Vec<DependencyInfo>, String> {
    let cargo_toml_path = root.join("Cargo.toml");
    let content = fs::read_to_string(&cargo_toml_path)
        .map_err(|e| format!("Failed to read Cargo.toml: {}", e))?;
    let cargo_toml: toml::Value = content
        .parse()
        .map_err(|e| format!("Failed to parse Cargo.toml: {}", e))?;

    let mut deps = Vec::new();

    // Check registry cache for resolved crates
    let cargo_home = std::env::var("CARGO_HOME")
        .unwrap_or_else(|_| {
            dirs_fallback().unwrap_or_else(|| ".cargo".to_string())
        });
    let registry_src = PathBuf::from(&cargo_home).join("registry").join("src");

    for section in &["dependencies", "dev-dependencies", "build-dependencies"] {
        if let Some(dep_table) = cargo_toml.get(section).and_then(|v| v.as_table()) {
            for (name, _value) in dep_table {
                // Try to find the crate source in the registry cache
                if let Some(dep) = find_crate_in_registry(&registry_src, name) {
                    deps.push(dep);
                }
            }
        }
    }

    Ok(deps)
}

/// Discover workspace members for cross-crate navigation
fn discover_workspace_members(root: &Path) -> Result<Vec<DependencyInfo>, String> {
    let cargo_toml_path = root.join("Cargo.toml");
    if !cargo_toml_path.exists() {
        return Ok(Vec::new());
    }

    let content = fs::read_to_string(&cargo_toml_path)
        .map_err(|e| format!("Failed to read Cargo.toml: {}", e))?;
    let cargo_toml: toml::Value = content
        .parse()
        .map_err(|e| format!("Failed to parse Cargo.toml: {}", e))?;

    let mut deps = Vec::new();

    if let Some(members) = cargo_toml
        .get("workspace")
        .and_then(|w| w.get("members"))
        .and_then(|m| m.as_array())
    {
        for member in members {
            if let Some(member_path) = member.as_str() {
                // Handle glob patterns simply (just check for direct paths)
                let member_dir = root.join(member_path);
                if member_dir.is_dir() {
                    let member_cargo = member_dir.join("Cargo.toml");
                    if member_cargo.exists() {
                        if let Ok(mc) = fs::read_to_string(&member_cargo) {
                            if let Ok(mc_toml) = mc.parse::<toml::Value>() {
                                let name = mc_toml
                                    .get("package")
                                    .and_then(|p| p.get("name"))
                                    .and_then(|n| n.as_str())
                                    .unwrap_or(member_path);

                                let mut declaration_files = Vec::new();
                                let lib_rs = member_dir.join("src").join("lib.rs");
                                if lib_rs.exists() {
                                    declaration_files.push(lib_rs);
                                }

                                if !declaration_files.is_empty() {
                                    deps.push(DependencyInfo {
                                        name: name.to_string(),
                                        version: None,
                                        source_path: member_dir,
                                        declaration_files,
                                    });
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    Ok(deps)
}

/// Try to find a crate's source in the Cargo registry cache
fn find_crate_in_registry(registry_src: &Path, crate_name: &str) -> Option<DependencyInfo> {
    if !registry_src.exists() {
        return None;
    }

    // Registry src has subdirs like "index.crates.io-HASH"
    let entries = fs::read_dir(registry_src).ok()?;
    for entry in entries.flatten() {
        let registry_dir = entry.path();
        if !registry_dir.is_dir() {
            continue;
        }

        // Look for crate_name-VERSION directories
        let crate_entries = fs::read_dir(&registry_dir).ok()?;
        let mut best_match: Option<PathBuf> = None;

        for crate_entry in crate_entries.flatten() {
            let name = crate_entry.file_name();
            let name_str = name.to_string_lossy();
            if name_str.starts_with(&format!("{}-", crate_name)) && crate_entry.path().is_dir() {
                // Pick the latest version (lexicographic)
                if best_match
                    .as_ref()
                    .map(|b| name_str.as_ref() > b.file_name().unwrap().to_string_lossy().as_ref())
                    .unwrap_or(true)
                {
                    best_match = Some(crate_entry.path());
                }
            }
        }

        if let Some(crate_dir) = best_match {
            let lib_rs = crate_dir.join("src").join("lib.rs");
            if lib_rs.exists() {
                return Some(DependencyInfo {
                    name: crate_name.to_string(),
                    version: None,
                    source_path: crate_dir,
                    declaration_files: vec![lib_rs],
                });
            }
        }
    }

    None
}

/// Fallback for CARGO_HOME when env var is not set
fn dirs_fallback() -> Option<String> {
    std::env::var("HOME")
        .ok()
        .map(|home| format!("{}/.cargo", home))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn test_detect() {
        let dir = tempdir().unwrap();
        let resolver = CargoResolver;

        assert!(!resolver.detect(dir.path()));

        fs::write(dir.path().join("Cargo.toml"), "[package]\nname = \"test\"").unwrap();
        assert!(resolver.detect(dir.path()));
    }

    #[test]
    fn test_discover_workspace_members() {
        let dir = tempdir().unwrap();

        // Create workspace Cargo.toml
        fs::write(
            dir.path().join("Cargo.toml"),
            r#"
[workspace]
members = ["crates/mylib"]
"#,
        )
        .unwrap();

        // Create member
        let member_dir = dir.path().join("crates").join("mylib");
        fs::create_dir_all(member_dir.join("src")).unwrap();
        fs::write(
            member_dir.join("Cargo.toml"),
            r#"
[package]
name = "mylib"
version = "0.1.0"
"#,
        )
        .unwrap();
        fs::write(member_dir.join("src").join("lib.rs"), "pub fn hello() {}").unwrap();

        let deps = discover_workspace_members(dir.path()).unwrap();
        assert_eq!(deps.len(), 1);
        assert_eq!(deps[0].name, "mylib");
    }
}
