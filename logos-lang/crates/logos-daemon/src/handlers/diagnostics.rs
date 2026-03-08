//! Diagnostics handler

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

    // Internal diagnostics (currently empty)
    let internal = json!({
        "kind": "full",
        "items": []
    });

    // Proxy to external LSP
    let language_id = state.get_document(uri).map(|d| d.language_id.clone());
    let external = language_id.and_then(|lang| {
        state.lsp_proxy.borrow_mut().request(&lang, "textDocument/diagnostic", params.clone())
    });

    let merged = merge::merge_diagnostics(internal, external);
    Response::success(id, merged)
}
