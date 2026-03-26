//! Diagnostics handler — PSI inspections + semantic analysis

use serde_json::{json, Value};

use crate::protocol::{DocumentSymbolParams, RequestId, Response};
use crate::state::State;
use crate::lsp_proxy::merge;

/// Handle textDocument/diagnostic
pub fn handle(state: &State, params: &Value, id: Option<RequestId>) -> Response {
    let parsed: DocumentSymbolParams = match serde_json::from_value(params.clone()) {
        Ok(p) => p,
        Err(e) => {
            return Response::error(
                id,
                crate::protocol::error_codes::INVALID_PARAMS,
                format!("Invalid diagnostic params: {}", e),
            );
        }
    };

    let uri = &parsed.text_document.uri;

    // Determine language and check for external LSP coverage
    let language_id = state.get_document(uri).map(|d| d.language_id.clone());
    let lang_str = language_id.as_deref().unwrap_or("");
    let has_external = state.lsp_proxy.borrow().has_client(lang_str);
    let policy = merge::get_diagnostic_policy(lang_str, has_external);

    // Vue files without Volar: return empty diagnostics immediately
    // Tree-sitter parses .vue as TypeScript, producing false positives for <template>/<style>
    if lang_str == "vue" && !has_external {
        log::debug!("Vue diagnostics suppressed (no Volar): {}", uri);
        return Response::success(id, json!({ "kind": "full", "items": [] }));
    }

    // Run PSI-based inspections
    let mut items: Vec<Value> = Vec::new();

    if let Some(psi_file) = state.get_psi_file(uri) {
        // Unused variable inspection
        let unused_inspection = logos_psi::inspection::UnusedVariableInspection;
        for result in logos_psi::inspection::PsiInspection::inspect(&unused_inspection, psi_file) {
            items.push(inspection_to_diagnostic(&result, "logos-psi"));
        }

        // Unresolved reference inspection — only in Smart mode to reduce false positives
        // (in basic mode, cross-file references would all appear unresolved)
        if state.is_smart_mode() {
            let unresolved_inspection = logos_psi::inspection::UnresolvedReferenceInspection;
            for result in logos_psi::inspection::PsiInspection::inspect(&unresolved_inspection, psi_file) {
                // Language-specific suppression of known builtins/special names
                let should_suppress = match lang_str {
                    "python" => is_python_suppressed(&result.message),
                    "rust" => is_rust_suppressed(&result.message),
                    _ => false,
                };
                if !should_suppress {
                    items.push(inspection_to_diagnostic(&result, "logos-psi"));
                }
            }
        }
    }

    // Also run semantic duplicate detection
    if let Some(doc) = state.get_document(uri) {
        let symbols = state.symbol_index.get_document_symbols(uri);
        let core_symbols: Vec<logos_core::Symbol> = symbols.iter().map(|s| {
            logos_core::Symbol {
                name: s.name.clone(),
                kind: s.kind,
                range: s.range,
                selection_range: s.selection_range,
                detail: s.container.clone(),
                children: Vec::new(),
            }
        }).collect();

        let lang_id = lang_str
            .parse::<logos_parser::LanguageId>()
            .unwrap_or(logos_parser::LanguageId::JavaScript);

        let analyzer = logos_semantic::SemanticAnalyzer::new(lang_id);
        let info = analyzer.analyze(&core_symbols, doc.content());
        for diag in &info.diagnostics {
            items.push(json!({
                "range": {
                    "start": {
                        "line": diag.range.start.line,
                        "character": diag.range.start.column
                    },
                    "end": {
                        "line": diag.range.end.line,
                        "character": diag.range.end.column
                    }
                },
                "severity": severity_to_lsp(diag.severity),
                "source": diag.source.as_deref().unwrap_or("logos-semantic"),
                "message": diag.message,
                "code": diag.code.as_deref().unwrap_or("")
            }));
        }
    }

    let internal = json!({
        "kind": "full",
        "items": items
    });

    // Proxy to external LSP
    let external = language_id.and_then(|lang| {
        state.lsp_proxy.borrow_mut().request(&lang, "textDocument/diagnostic", params.clone())
    });

    let merged = merge::merge_diagnostics(internal, external, &policy);
    Response::success(id, merged)
}

/// Convert PSI InspectionResult to LSP diagnostic JSON
fn inspection_to_diagnostic(result: &logos_psi::inspection::InspectionResult, source: &str) -> Value {
    use logos_psi::inspection::InspectionSeverity;

    let severity = match result.severity {
        InspectionSeverity::Error => 1,
        InspectionSeverity::Warning => 2,
        InspectionSeverity::Info => 3,
        InspectionSeverity::Hint => 4,
    };

    json!({
        "range": {
            "start": {
                "line": result.range.start.line,
                "character": result.range.start.column
            },
            "end": {
                "line": result.range.end.line,
                "character": result.range.end.column
            }
        },
        "severity": severity,
        "source": source,
        "message": result.message,
        "code": result.code
    })
}

/// Convert core DiagnosticSeverity to LSP severity number
fn severity_to_lsp(severity: logos_core::DiagnosticSeverity) -> u32 {
    match severity {
        logos_core::DiagnosticSeverity::Error => 1,
        logos_core::DiagnosticSeverity::Warning => 2,
        logos_core::DiagnosticSeverity::Information => 3,
        logos_core::DiagnosticSeverity::Hint => 4,
    }
}

/// Publish diagnostics for a document as a textDocument/publishDiagnostics notification.
/// Called after didOpen/didChange to proactively push PSI diagnostics to the editor.
pub fn publish_diagnostics_notification(
    state: &State,
    uri: &str,
    send_notification: &mut dyn FnMut(&str),
) {
    let language_id = state.get_document(uri).map(|d| d.language_id.clone());
    let lang_str = language_id.as_deref().unwrap_or("");
    let has_external = state.lsp_proxy.borrow().has_client(lang_str);

    // Vue files without Volar: skip (tree-sitter false positives)
    if lang_str == "vue" && !has_external {
        return;
    }

    let mut items: Vec<Value> = Vec::new();

    // PSI inspections
    if let Some(psi_file) = state.get_psi_file(uri) {
        let unused_inspection = logos_psi::inspection::UnusedVariableInspection;
        for result in logos_psi::inspection::PsiInspection::inspect(&unused_inspection, psi_file) {
            items.push(inspection_to_diagnostic(&result, "logos-psi"));
        }

        if state.is_smart_mode() {
            let unresolved_inspection = logos_psi::inspection::UnresolvedReferenceInspection;
            for result in logos_psi::inspection::PsiInspection::inspect(&unresolved_inspection, psi_file) {
                let should_suppress = match lang_str {
                    "python" => is_python_suppressed(&result.message),
                    "rust" => is_rust_suppressed(&result.message),
                    _ => false,
                };
                if !should_suppress {
                    items.push(inspection_to_diagnostic(&result, "logos-psi"));
                }
            }
        }
    }

    // Semantic duplicate detection
    if let Some(doc) = state.get_document(uri) {
        let symbols = state.symbol_index.get_document_symbols(uri);
        let core_symbols: Vec<logos_core::Symbol> = symbols.iter().map(|s| {
            logos_core::Symbol {
                name: s.name.clone(),
                kind: s.kind,
                range: s.range,
                selection_range: s.selection_range,
                detail: s.container.clone(),
                children: Vec::new(),
            }
        }).collect();

        let lang_id = lang_str
            .parse::<logos_parser::LanguageId>()
            .unwrap_or(logos_parser::LanguageId::JavaScript);

        let analyzer = logos_semantic::SemanticAnalyzer::new(lang_id);
        let info = analyzer.analyze(&core_symbols, doc.content());
        for diag in &info.diagnostics {
            items.push(json!({
                "range": {
                    "start": {
                        "line": diag.range.start.line,
                        "character": diag.range.start.column
                    },
                    "end": {
                        "line": diag.range.end.line,
                        "character": diag.range.end.column
                    }
                },
                "severity": severity_to_lsp(diag.severity),
                "source": diag.source.as_deref().unwrap_or("logos-semantic"),
                "message": diag.message,
                "code": diag.code.as_deref().unwrap_or("")
            }));
        }
    }

    // Emit notification
    let notification = json!({
        "jsonrpc": "2.0",
        "method": "textDocument/publishDiagnostics",
        "params": {
            "uri": uri,
            "diagnostics": items
        }
    });
    let json_str = serde_json::to_string(&notification).unwrap();
    send_notification(&json_str);
}

/// Publish diagnostics for all currently open documents.
/// Called after indexing completes to refresh diagnostics with indexed data.
pub fn publish_all_open_diagnostics(
    state: &State,
    send_notification: &mut dyn FnMut(&str),
) {
    let uris: Vec<String> = state.documents.keys().cloned().collect();
    for uri in &uris {
        publish_diagnostics_notification(state, uri, send_notification);
    }
}

/// Check if an unresolved reference diagnostic should be suppressed for Python.
/// Extracts the symbol name from the message "Cannot resolve symbol 'name'"
fn is_python_suppressed(message: &str) -> bool {
    if let Some(name) = extract_symbol_name(message) {
        logos_psi::python::is_python_builtin(name)
            || logos_psi::python::is_python_stdlib_module(name)
    } else {
        false
    }
}

/// Check if an unresolved reference diagnostic should be suppressed for Rust.
fn is_rust_suppressed(message: &str) -> bool {
    if let Some(name) = extract_symbol_name(message) {
        logos_psi::rust_lang::is_rust_builtin(name)
            || logos_psi::rust_lang::is_macro_call(name)
    } else {
        false
    }
}

/// Extract the symbol name from "Cannot resolve symbol 'name'"
fn extract_symbol_name(message: &str) -> Option<&str> {
    let start = message.find('\'')?;
    let end = message.rfind('\'')?;
    if start < end {
        Some(&message[start + 1..end])
    } else {
        None
    }
}
