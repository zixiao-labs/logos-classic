//! Go Module Dependency Resolver
//!
//! Discovers Go dependencies from go.mod and indexes their exported types
//! from the Go module cache ($GOMODCACHE or $GOPATH/pkg/mod).

use crate::dependency_index::{DependencyInfo, DependencyResolver};
use std::fs;
use std::path::{Path, PathBuf};

pub struct GoResolver;

impl DependencyResolver for GoResolver {
    fn ecosystem(&self) -> &str {
        "go"
    }

    fn detect(&self, root: &Path) -> bool {
        root.join("go.mod").exists()
    }

    fn discover(&self, root: &Path) -> Result<Vec<DependencyInfo>, String> {
        let go_mod_path = root.join("go.mod");
        let content = fs::read_to_string(&go_mod_path)
            .map_err(|e| format!("Failed to read go.mod: {}", e))?;

        let mod_cache = find_go_mod_cache();
        let mut deps = Vec::new();
        let mut in_require = false;

        for line in content.lines() {
            let line = line.trim();

            if line.starts_with("require (") || line == "require (" {
                in_require = true;
                continue;
            }
            if line == ")" {
                in_require = false;
                continue;
            }

            // Single-line require
            let dep_line = if in_require {
                line.to_string()
            } else if let Some(stripped) = line.strip_prefix("require ") {
                stripped.to_string()
            } else {
                continue;
            };

            // Parse "module/path v1.2.3"
            let parts: Vec<&str> = dep_line.split_whitespace().collect();
            if parts.len() >= 2 {
                let module_path = parts[0];
                let version = parts[1];

                // Skip indirect deps (have // indirect comment)
                if dep_line.contains("// indirect") {
                    continue;
                }

                if let Some(ref cache_dir) = mod_cache {
                    if let Some(dep) =
                        resolve_go_module(cache_dir, module_path, version)
                    {
                        deps.push(dep);
                    }
                }
            }
        }

        Ok(deps)
    }
}

/// Find the Go module cache directory
fn find_go_mod_cache() -> Option<PathBuf> {
    // GOMODCACHE takes priority
    if let Ok(cache) = std::env::var("GOMODCACHE") {
        let p = PathBuf::from(cache);
        if p.exists() {
            return Some(p);
        }
    }

    // Fallback: $GOPATH/pkg/mod
    if let Ok(gopath) = std::env::var("GOPATH") {
        let p = PathBuf::from(gopath).join("pkg").join("mod");
        if p.exists() {
            return Some(p);
        }
    }

    // Default: ~/go/pkg/mod
    if let Ok(home) = std::env::var("HOME") {
        let p = PathBuf::from(home).join("go").join("pkg").join("mod");
        if p.exists() {
            return Some(p);
        }
    }

    None
}

/// Resolve a Go module to its cached source directory
fn resolve_go_module(
    cache_dir: &Path,
    module_path: &str,
    version: &str,
) -> Option<DependencyInfo> {
    // Go module cache uses case-encoded paths (uppercase → !lowercase)
    let encoded_path = encode_module_path(module_path);
    let module_dir = cache_dir
        .join(&encoded_path)
        .join(format!("@{}", version));

    if !module_dir.exists() {
        // Try without case encoding
        let direct = cache_dir.join(module_path).join(format!("@{}", version));
        if !direct.exists() {
            return None;
        }
        return resolve_module_dir(&direct, module_path);
    }

    resolve_module_dir(&module_dir, module_path)
}

fn resolve_module_dir(module_dir: &Path, module_path: &str) -> Option<DependencyInfo> {
    let mut declaration_files = Vec::new();
    collect_go_files(module_dir, &mut declaration_files, 0);

    if declaration_files.is_empty() {
        return None;
    }

    // Use the last segment of the module path as the package name
    let name = module_path.rsplit('/').next().unwrap_or(module_path);

    Some(DependencyInfo {
        name: name.to_string(),
        version: None,
        source_path: module_dir.to_path_buf(),
        declaration_files,
    })
}

/// Encode a Go module path for the module cache filesystem
fn encode_module_path(path: &str) -> String {
    let mut encoded = String::new();
    for c in path.chars() {
        if c.is_uppercase() {
            encoded.push('!');
            encoded.push(c.to_lowercase().next().unwrap_or(c));
        } else {
            encoded.push(c);
        }
    }
    encoded
}

/// Collect .go files (excluding test files)
fn collect_go_files(dir: &Path, out: &mut Vec<PathBuf>, depth: usize) {
    if depth > 2 {
        return; // Only index top-level and one level deep
    }

    let entries = match fs::read_dir(dir) {
        Ok(e) => e,
        Err(_) => return,
    };

    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
            if !name.starts_with('.') && name != "testdata" && name != "vendor" {
                collect_go_files(&path, out, depth + 1);
            }
        } else if path.is_file() {
            if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                if name.ends_with(".go") && !name.ends_with("_test.go") {
                    out.push(path);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn test_detect() {
        let dir = tempdir().unwrap();
        let resolver = GoResolver;

        assert!(!resolver.detect(dir.path()));

        fs::write(dir.path().join("go.mod"), "module example.com/test").unwrap();
        assert!(resolver.detect(dir.path()));
    }

    #[test]
    fn test_encode_module_path() {
        assert_eq!(encode_module_path("github.com/user/repo"), "github.com/user/repo");
        assert_eq!(
            encode_module_path("github.com/Azure/azure-sdk"),
            "github.com/!azure/azure-sdk"
        );
    }
}
