//! References handler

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
    let position = Position::new(parsed.position.line, parsed.position.character);

    // Find the symbol at the given position
    let internal = match state.symbol_index.find_at_position(uri, position) {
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
    };

    // Proxy to external LSP
    let language_id = state.get_document(uri).map(|d| d.language_id.clone());
    let external = language_id.and_then(|lang| {
        state.lsp_proxy.borrow_mut().request(&lang, "textDocument/references", params.clone())
    });

    let merged = merge::merge_references(internal, external);
    Response::success(id, merged)
}
