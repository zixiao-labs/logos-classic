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

    // Internal diagnostics (currently empty — Phase 2 will wire semantic analysis)
    let internal = json!({
        "kind": "full",
        "items": []
    });

    // Proxy to external LSP
    let external = language_id.and_then(|lang| {
        state.lsp_proxy.borrow_mut().request(&lang, "textDocument/diagnostic", params.clone())
    });

    let merged = merge::merge_diagnostics(internal, external, &policy);
    Response::success(id, merged)
}
