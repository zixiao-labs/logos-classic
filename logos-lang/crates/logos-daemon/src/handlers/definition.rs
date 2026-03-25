//! Definition handler — PSI scope-aware go-to-definition

use serde_json::{json, Value};
use logos_core::Position;

use crate::protocol::{TextDocumentPositionParams, RequestId, Response};
use crate::state::State;
use crate::lsp_proxy::merge;

/// Handle textDocument/definition
pub fn handle(state: &State, params: &Value, id: Option<RequestId>) -> Response {
    let parsed: TextDocumentPositionParams = match serde_json::from_value(params.clone()) {
        Ok(p) => p,
        Err(e) => {
            return Response::error(
                id,
                crate::protocol::error_codes::INVALID_PARAMS,
                format!("Invalid definition params: {}", e),
            );
        }
    };

    let uri = &parsed.text_document.uri;
    let line = parsed.position.line;
    let col = parsed.position.character;

    // Try PSI-based scope-aware resolution first
    let internal = if let Some(psi_file) = state.get_psi_file(uri) {
        if let Some(symbol_id) = psi_file.resolve_at_offset(line, col) {
            // Found the definition via scope resolution
            if let Some(def_element) = psi_file.get_element(symbol_id) {
                json!({
                    "uri": uri,
                    "range": {
                        "start": {
                            "line": def_element.range.start.line,
                            "character": def_element.range.start.column
                        },
                        "end": {
                            "line": def_element.range.end.line,
                            "character": def_element.range.end.column
                        }
                    }
                })
            } else {
                Value::Null
            }
        } else {
            // PSI couldn't resolve — fall back to symbol index
            let position = Position::new(line, col);
            symbol_index_definition(state, uri, position)
        }
    } else {
        // No PSI file — use symbol index
        let position = Position::new(line, col);
        symbol_index_definition(state, uri, position)
    };

    // Proxy to external LSP
    let language_id = state.get_document(uri).map(|d| d.language_id.clone());
    let external = language_id.and_then(|lang| {
        state.lsp_proxy.borrow_mut().request(&lang, "textDocument/definition", params.clone())
    });

    let merged = merge::merge_definition(internal, external);
    Response::success(id, merged)
}

/// Fallback: definition lookup via flat symbol index
fn symbol_index_definition(state: &State, uri: &str, position: Position) -> Value {
    if let Some(symbol) = state.symbol_index.find_at_position(uri, position) {
        json!({
            "uri": symbol.uri,
            "range": {
                "start": {
                    "line": symbol.range.start.line,
                    "character": symbol.range.start.column
                },
                "end": {
                    "line": symbol.range.end.line,
                    "character": symbol.range.end.column
                }
            }
        })
    } else {
        Value::Null
    }
}
