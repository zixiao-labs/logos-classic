//! Definition handler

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
    let position = Position::new(parsed.position.line, parsed.position.character);

    let internal = if let Some(symbol) = state.symbol_index.find_at_position(uri, position) {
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
    };

    // Proxy to external LSP
    let language_id = state.get_document(uri).map(|d| d.language_id.clone());
    let external = language_id.and_then(|lang| {
        state.lsp_proxy.borrow_mut().request(&lang, "textDocument/definition", params.clone())
    });

    let merged = merge::merge_definition(internal, external);
    Response::success(id, merged)
}
