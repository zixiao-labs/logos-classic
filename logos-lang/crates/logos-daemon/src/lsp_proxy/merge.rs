//! Merge strategies for combining internal and external LSP results

use serde_json::{json, Value};
use std::collections::HashSet;

/// Policy controlling which internal diagnostics are emitted
#[derive(Debug, Clone)]
pub enum DiagnosticPolicy {
    /// Include all internal diagnostics (no external LSP coverage)
    All,
    /// Suppress specific diagnostic codes when external LSP is active
    SuppressCodes(Vec<&'static str>),
    /// Suppress all internal diagnostics (external LSP covers everything)
    SuppressAll,
}

/// Determine the diagnostic policy for a language based on external LSP availability
pub fn get_diagnostic_policy(language_id: &str, has_external_lsp: bool) -> DiagnosticPolicy {
    if !has_external_lsp {
        return DiagnosticPolicy::All;
    }
    match language_id {
        // tsserver / volar covers these completely
        "typescript" | "typescriptreact" | "javascript" | "javascriptreact" | "vue" => {
            DiagnosticPolicy::SuppressAll
        }
        // External LSP covers type checking; keep daemon-unique diagnostics (e.g. unused code)
        "rust" | "python" | "go" | "c" | "cpp" | "java" => DiagnosticPolicy::SuppressCodes(vec![
            "undefined-variable",
            "undefined-function",
            "type-mismatch",
            "argument-count",
            "return-type-mismatch",
            "nullable-access",
        ]),
        _ => DiagnosticPolicy::All,
    }
}

/// Apply the diagnostic policy to filter internal diagnostics
fn apply_policy(items: &[Value], policy: &DiagnosticPolicy) -> Vec<Value> {
    match policy {
        DiagnosticPolicy::All => items.to_vec(),
        DiagnosticPolicy::SuppressAll => Vec::new(),
        DiagnosticPolicy::SuppressCodes(codes) => items
            .iter()
            .filter(|item| {
                let code = item
                    .get("code")
                    .and_then(|c| c.as_str())
                    .unwrap_or("");
                !codes.contains(&code)
            })
            .cloned()
            .collect(),
    }
}

/// Merge completion lists: combine both arrays, dedup by label
pub fn merge_completion(internal: Value, external: Option<Value>) -> Value {
    let external = match external {
        Some(v) => v,
        None => return internal,
    };

    let mut seen = HashSet::new();
    let mut items = Vec::new();

    // Get items from internal result
    let internal_items = internal
        .get("items")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    // Get items from external result
    let external_items = external
        .get("items")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    // External items first (typically higher quality)
    for item in external_items {
        if let Some(label) = item.get("label").and_then(|l| l.as_str()) {
            if seen.insert(label.to_string()) {
                items.push(item);
            }
        }
    }

    for item in internal_items {
        if let Some(label) = item.get("label").and_then(|l| l.as_str()) {
            if seen.insert(label.to_string()) {
                items.push(item);
            }
        }
    }

    json!({
        "isIncomplete": false,
        "items": items,
    })
}

/// Merge hover: prefer external (richer type info), fallback to internal
pub fn merge_hover(internal: Value, external: Option<Value>) -> Value {
    match external {
        Some(v) if !v.is_null() => v,
        _ => internal,
    }
}

/// Merge definition: prefer external (understands imports), fallback to internal
pub fn merge_definition(internal: Value, external: Option<Value>) -> Value {
    match external {
        Some(v) if !v.is_null() => v,
        _ => internal,
    }
}

/// Merge references: combine both arrays, dedup by uri+range
pub fn merge_references(internal: Value, external: Option<Value>) -> Value {
    let external = match external {
        Some(v) => v,
        None => return internal,
    };

    let internal_arr = internal.as_array().cloned().unwrap_or_default();
    let external_arr = external.as_array().cloned().unwrap_or_default();

    let mut seen = HashSet::new();
    let mut merged = Vec::new();

    for item in external_arr.iter().chain(internal_arr.iter()) {
        let key = make_location_key(item);
        if seen.insert(key) {
            merged.push(item.clone());
        }
    }

    json!(merged)
}

/// Merge diagnostics: combine both, tag source, apply policy to internal
pub fn merge_diagnostics(internal: Value, external: Option<Value>, policy: &DiagnosticPolicy) -> Value {
    let mut items = Vec::new();

    // Filter and tag internal diagnostics according to policy
    if let Some(internal_items) = internal.get("items").and_then(|v| v.as_array()) {
        let filtered = apply_policy(internal_items, policy);
        for item in filtered {
            let mut tagged = item;
            if let Some(obj) = tagged.as_object_mut() {
                obj.insert("source".to_string(), json!("logos"));
            }
            items.push(tagged);
        }
    }

    // Tag external diagnostics (always included)
    if let Some(ref ext) = external {
        if let Some(external_items) = ext.get("items").and_then(|v| v.as_array()) {
            for item in external_items {
                let mut tagged = item.clone();
                if let Some(obj) = tagged.as_object_mut() {
                    obj.insert("source".to_string(), json!("lsp"));
                }
                items.push(tagged);
            }
        }
    }

    json!({
        "kind": "full",
        "items": items,
    })
}

/// Merge document symbols: prefer external, fallback to internal
pub fn merge_document_symbols(internal: Value, external: Option<Value>) -> Value {
    match external {
        Some(v) if v.as_array().is_some_and(|a| !a.is_empty()) => v,
        _ => internal,
    }
}

/// Merge rename: prefer external, fallback to internal
pub fn merge_rename(internal: Value, external: Option<Value>) -> Value {
    match external {
        Some(v) if !v.is_null() => v,
        _ => internal,
    }
}

/// Create a dedup key from a location object (uri + range)
fn make_location_key(location: &Value) -> String {
    let uri = location
        .get("uri")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let range = location.get("range").unwrap_or(&Value::Null);
    format!("{}:{}", uri, range)
}
