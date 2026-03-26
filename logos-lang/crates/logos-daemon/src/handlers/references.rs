//! References handler — PSI scope-aware find-all-references

use serde_json::{json, Value};
use logos_core::Position;

use crate::protocol::{TextDocumentPositionParams, RequestId, Response};
use crate::state::State;
use crate::lsp_proxy::merge;

/// Handle textDocument/references
pub fn handle(state: &State, params: &Value, id: Option<RequestId>) -> Response {
    let parsed: TextDocumentPositionParams = match serde_json::from_value(params.clone()) {
        Ok(p) => p,
        Err(e) => {
            return Response::error(
                id,
                crate::protocol::error_codes::INVALID_PARAMS,
                format!("Invalid references params: {}", e),
            );
        }
    };

    let uri = &parsed.text_document.uri;
    let line = parsed.position.line;
    let col = parsed.position.character;

    // Try PSI-based scope-aware reference finding first
    let internal = if let Some(psi_file) = state.get_psi_file(uri) {
        let mut locations = Vec::new();

        // Find the element at cursor position
        if let Some(element) = psi_file.element_at_offset(line, col) {
            // Determine the definition symbol ID
            let def_id = if let Some(resolved) = psi_file.resolve_at_offset(line, col) {
                // Cursor is on a reference — resolved gives us the definition
                Some(resolved)
            } else {
                // Cursor might be on the declaration itself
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
            };

            if let Some(symbol_id) = def_id {
                // Include the declaration itself
                if let Some(decl) = psi_file.get_element(symbol_id) {
                    locations.push(json!({
                        "uri": uri,
                        "range": {
                            "start": {
                                "line": decl.range.start.line,
                                "character": decl.range.start.column
                            },
                            "end": {
                                "line": decl.range.end.line,
                                "character": decl.range.end.column
                            }
                        }
                    }));
                }

                // Find all references that resolve to this symbol
                for ref_element in psi_file.find_references(symbol_id) {
                    locations.push(json!({
                        "uri": uri,
                        "range": {
                            "start": {
                                "line": ref_element.range.start.line,
                                "character": ref_element.range.start.column
                            },
                            "end": {
                                "line": ref_element.range.end.line,
                                "character": ref_element.range.end.column
                            }
                        }
                    }));
                }
            }
        }

        // If PSI found nothing, fall back to symbol index
        if locations.is_empty() {
            let position = Position::new(line, col);
            symbol_index_references(state, uri, position)
        } else {
            json!(locations)
        }
    } else {
        // No PSI file — use symbol index
        let position = Position::new(line, col);
        symbol_index_references(state, uri, position)
    };

    // Proxy to external LSP
    let language_id = state.get_document(uri).map(|d| d.language_id.clone());
    let external = language_id.and_then(|lang| {
        state.lsp_proxy.borrow_mut().request(&lang, "textDocument/references", params.clone())
    });

    let merged = merge::merge_references(internal, external);
    Response::success(id, merged)
}

/// Fallback: reference finding via flat symbol index (substring name matching)
fn symbol_index_references(state: &State, uri: &str, position: Position) -> Value {
    match state.symbol_index.find_at_position(uri, position) {
        Some(symbol) => {
            let symbol_name = symbol.name.clone();
            let references: Vec<_> = state.symbol_index.search(&symbol_name)
                .iter()
                .map(|s| {
                    json!({
                        "uri": s.uri,
                        "range": {
                            "start": {
                                "line": s.selection_range.start.line,
                                "character": s.selection_range.start.column
                            },
                            "end": {
                                "line": s.selection_range.end.line,
                                "character": s.selection_range.end.column
                            }
                        }
                    })
                })
                .collect();
            json!(references)
        }
        None => json!([]),
    }
}
