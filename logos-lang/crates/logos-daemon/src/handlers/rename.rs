//! Rename handler — PSI scope-aware rename

use serde_json::{json, Value};
use std::collections::HashMap;
use logos_core::Position;

use crate::protocol::{TextDocumentPositionParams, RenameParams, RequestId, Response};
use crate::state::State;
use crate::lsp_proxy::merge;

/// Handle textDocument/prepareRename
pub fn prepare(state: &State, params: &Value, id: Option<RequestId>) -> Response {
    let parsed: TextDocumentPositionParams = match serde_json::from_value(params.clone()) {
        Ok(p) => p,
        Err(e) => {
            return Response::error(
                id,
                crate::protocol::error_codes::INVALID_PARAMS,
                format!("Invalid prepareRename params: {}", e),
            );
        }
    };

    let uri = &parsed.text_document.uri;
    let line = parsed.position.line;
    let col = parsed.position.character;

    // Try PSI first
    if let Some(psi_file) = state.get_psi_file(uri) {
        if let Some(element) = psi_file.element_at_offset(line, col) {
            if let Some(name) = &element.name {
                let result = json!({
                    "range": {
                        "start": {
                            "line": element.range.start.line,
                            "character": element.range.start.column
                        },
                        "end": {
                            "line": element.range.end.line,
                            "character": element.range.end.column
                        }
                    },
                    "placeholder": name
                });
                return Response::success(id, result);
            }
        }
    }

    // Fallback to symbol index
    let position = Position::new(line, col);
    if let Some(symbol) = state.symbol_index.find_at_position(uri, position) {
        let result = json!({
            "range": {
                "start": {
                    "line": symbol.selection_range.start.line,
                    "character": symbol.selection_range.start.column
                },
                "end": {
                    "line": symbol.selection_range.end.line,
                    "character": symbol.selection_range.end.column
                }
            },
            "placeholder": symbol.name
        });
        return Response::success(id, result);
    }

    Response::null_result(id)
}

/// Handle textDocument/rename
pub fn handle(state: &State, params: &Value, id: Option<RequestId>) -> Response {
    let parsed: RenameParams = match serde_json::from_value(params.clone()) {
        Ok(p) => p,
        Err(e) => {
            return Response::error(
                id,
                crate::protocol::error_codes::INVALID_PARAMS,
                format!("Invalid rename params: {}", e),
            );
        }
    };

    let uri = &parsed.text_document.uri;
    let line = parsed.position.line;
    let col = parsed.position.character;
    let new_name = &parsed.new_name;

    // Try PSI-based scope-aware rename first
    let internal = if let Some(psi_file) = state.get_psi_file(uri) {
        let mut edits = Vec::new();

        // Determine the target definition symbol ID
        let def_id = if let Some(resolved) = psi_file.resolve_at_offset(line, col) {
            Some(resolved)
        } else if let Some(element) = psi_file.element_at_offset(line, col) {
            use logos_psi::element::PsiElementKind;
            match element.kind {
                PsiElementKind::Function
                | PsiElementKind::Method
                | PsiElementKind::Class
                | PsiElementKind::Struct
                | PsiElementKind::Variable
                | PsiElementKind::Parameter
                | PsiElementKind::Field
                | PsiElementKind::Enum
                | PsiElementKind::Interface => Some(element.id),
                _ => None,
            }
        } else {
            None
        };

        if let Some(symbol_id) = def_id {
            // Rename the declaration itself
            if let Some(decl) = psi_file.get_element(symbol_id) {
                if decl.name.is_some() {
                    edits.push(json!({
                        "range": {
                            "start": {
                                "line": decl.range.start.line,
                                "character": decl.range.start.column
                            },
                            "end": {
                                "line": decl.range.end.line,
                                "character": decl.range.end.column
                            }
                        },
                        "newText": new_name
                    }));
                }
            }

            // Rename all references
            for ref_element in psi_file.find_references(symbol_id) {
                edits.push(json!({
                    "range": {
                        "start": {
                            "line": ref_element.range.start.line,
                            "character": ref_element.range.start.column
                        },
                        "end": {
                            "line": ref_element.range.end.line,
                            "character": ref_element.range.end.column
                        }
                    },
                    "newText": new_name
                }));
            }
        }

        if edits.is_empty() {
            // Fall back to symbol index
            symbol_index_rename(state, uri, line, col, new_name)
        } else {
            let mut changes: HashMap<String, Vec<Value>> = HashMap::new();
            changes.insert(uri.to_string(), edits);
            json!({ "changes": changes })
        }
    } else {
        symbol_index_rename(state, uri, line, col, new_name)
    };

    // Proxy to external LSP
    let language_id = state.get_document(uri).map(|d| d.language_id.clone());
    let external = language_id.and_then(|lang| {
        state.lsp_proxy.borrow_mut().request(&lang, "textDocument/rename", params.clone())
    });

    let merged = merge::merge_rename(internal, external);
    Response::success(id, merged)
}

/// Fallback: rename via flat symbol index (substring name matching)
fn symbol_index_rename(state: &State, uri: &str, line: u32, col: u32, new_name: &str) -> Value {
    let position = Position::new(line, col);
    let symbol = match state.symbol_index.find_at_position(uri, position) {
        Some(s) => s,
        None => return json!({ "changes": {} }),
    };

    let old_name = symbol.name.clone();
    let references = state.symbol_index.search(&old_name);
    let mut changes: HashMap<String, Vec<Value>> = HashMap::new();

    for s in references {
        let edit = json!({
            "range": {
                "start": {
                    "line": s.selection_range.start.line,
                    "character": s.selection_range.start.column
                },
                "end": {
                    "line": s.selection_range.end.line,
                    "character": s.selection_range.end.column
                }
            },
            "newText": new_name
        });
        changes.entry(s.uri.clone()).or_default().push(edit);
    }

    json!({ "changes": changes })
}
