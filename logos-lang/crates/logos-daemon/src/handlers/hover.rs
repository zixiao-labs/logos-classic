//! Hover handler

use serde_json::{json, Value};
use logos_core::Position;

use crate::protocol::{TextDocumentPositionParams, RequestId, Response};
use crate::state::State;
use crate::lsp_proxy::merge;

/// Handle textDocument/hover
pub fn handle(state: &State, params: &Value, id: Option<RequestId>) -> Response {
    let parsed: TextDocumentPositionParams = match serde_json::from_value(params.clone()) {
        Ok(p) => p,
        Err(e) => {
            return Response::error(
                id,
                crate::protocol::error_codes::INVALID_PARAMS,
                format!("Invalid hover params: {}", e),
            );
        }
    };

    let uri = &parsed.text_document.uri;
    let position = Position::new(parsed.position.line, parsed.position.character);

    let internal = if let Some(symbol) = state.symbol_index.find_at_position(uri, position) {
        json!({
            "contents": {
                "kind": "markdown",
                "value": format!("**{}** ({})", symbol.name, format!("{:?}", symbol.kind))
            },
            "range": {
                "start": {
                    "line": symbol.selection_range.start.line,
                    "character": symbol.selection_range.start.column
                },
                "end": {
                    "line": symbol.selection_range.end.line,
                    "character": symbol.selection_range.end.column
                }
            }
        })
    } else {
        Value::Null
    };

    // Proxy to external LSP
    let language_id = state.get_document(uri).map(|d| d.language_id.clone());
    let external = language_id.and_then(|lang| {
        state.lsp_proxy.borrow_mut().request(&lang, "textDocument/hover", params.clone())
    });

    let merged = merge::merge_hover(internal, external);
    Response::success(id, merged)
}
