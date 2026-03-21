//! Python Dependency Resolver
//!
//! Discovers Python packages from requirements.txt/pyproject.toml and indexes
//! their type stubs (.pyi files) from site-packages or typeshed.

use crate::dependency_index::{DependencyInfo, DependencyResolver};
use std::fs;
use std::path::{Path, PathBuf};

pub struct PythonResolver;

impl DependencyResolver for PythonResolver {
    fn ecosystem(&self) -> &str {
        "pip"
    }

    fn detect(&self, root: &Path) -> bool {
        root.join("requirements.txt").exists()
            || root.join("pyproject.toml").exists()
            || root.join("setup.py").exists()
            || root.join("setup.cfg").exists()
            || root.join("Pipfile").exists()
    }

    fn discover(&self, root: &Path) -> Result<Vec<DependencyInfo>, String> {
        let mut dep_names = Vec::new();

        // Parse requirements.txt
        if let Ok(content) = fs::read_to_string(root.join("requirements.txt")) {
            for line in content.lines() {
                let line = line.trim();
                if line.is_empty() || line.starts_with('#') || line.starts_with('-') {
                    continue;
                }
                // Extract package name (before any version specifier)
                let name = line
                    .split(|c: char| c == '=' || c == '>' || c == '<' || c == '!' || c == '[' || c == ';')
                    .next()
                    .unwrap_or(line)
                    .trim();
                if !name.is_empty() {
                    dep_names.push(name.to_string());
                }
            }
        }

        // Parse pyproject.toml
        if let Ok(content) = fs::read_to_string(root.join("pyproject.toml")) {
            if let Ok(toml_val) = content.parse::<toml::Value>() {
                // [project] dependencies
                if let Some(deps) = toml_val
                    .get("project")
                    .and_then(|p| p.get("dependencies"))
                    .and_then(|d| d.as_array())
                {
                    for dep in deps {
                        if let Some(s) = dep.as_str() {
                            let name = s
                                .split(|c: char| !c.is_alphanumeric() && c != '-' && c != '_')
                                .next()
                                .unwrap_or(s);
                            dep_names.push(name.to_string());
                        }
                    }
                }
            }
        }

        // Find site-packages directories
        let site_packages = find_site_packages(root);
        let mut deps = Vec::new();

        for name in dep_names {
            // Normalize package name (PEP 503: - → _, lowercase)
            let normalized = name.replace('-', "_").to_lowercase();

            for sp in &site_packages {
                let mut declaration_files = Vec::new();

                // Check for package directory with .pyi files
                let pkg_dir = sp.join(&normalized);
                if pkg_dir.is_dir() {
                    collect_pyi_files(&pkg_dir, &mut declaration_files, 0);
                }

                // Check for package-stubs directory
                let stubs_dir = sp.join(format!("{}-stubs", normalized));
                if stubs_dir.is_dir() {
                    collect_pyi_files(&stubs_dir, &mut declaration_files, 0);
                }

                // Check for single-file stub
                let stub_file = sp.join(format!("{}.pyi", normalized));
                if stub_file.exists() {
                    declaration_files.push(stub_file);
                }

                if !declaration_files.is_empty() {
                    deps.push(DependencyInfo {
                        name: name.clone(),
                        version: None,
                        source_path: pkg_dir,
                        declaration_files,
                    });
                    break; // Found in this site-packages, skip others
                }
            }
        }

        Ok(deps)
    }
}

/// Find Python site-packages directories
fn find_site_packages(root: &Path) -> Vec<PathBuf> {
    let mut dirs = Vec::new();

    // Check for virtualenv
    for venv_name in &[".venv", "venv", ".env", "env"] {
        let venv = root.join(venv_name);
        if venv.is_dir() {
            // Unix: .venv/lib/pythonX.Y/site-packages
            if let Ok(lib_entries) = fs::read_dir(venv.join("lib")) {
                for entry in lib_entries.flatten() {
                    let sp = entry.path().join("site-packages");
                    if sp.is_dir() {
                        dirs.push(sp);
                    }
                }
            }
            // Windows: .venv/Lib/site-packages
            let win_sp = venv.join("Lib").join("site-packages");
            if win_sp.is_dir() {
                dirs.push(win_sp);
            }
        }
    }

    dirs
}

/// Recursively collect .pyi files
fn collect_pyi_files(dir: &Path, out: &mut Vec<PathBuf>, depth: usize) {
    if depth > 3 {
        return;
    }

    let entries = match fs::read_dir(dir) {
        Ok(e) => e,
        Err(_) => return,
    };

    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
            if !name.starts_with('.') && name != "__pycache__" {
                collect_pyi_files(&path, out, depth + 1);
            }
        } else if path.extension().is_some_and(|e| e == "pyi") {
            out.push(path);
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
        let resolver = PythonResolver;

        assert!(!resolver.detect(dir.path()));

        fs::write(dir.path().join("requirements.txt"), "").unwrap();
        assert!(resolver.detect(dir.path()));
    }
}
