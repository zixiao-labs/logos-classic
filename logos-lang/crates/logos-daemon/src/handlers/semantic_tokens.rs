//! Semantic tokens handler
//!
//! Provides textDocument/semanticTokens/full by combining:
//! 1. External LSP semantic tokens (when available)
//! 2. Tree-sitter based token mapping (fallback)

use serde_json::{json, Value};

use crate::protocol::{RequestId, Response};
use crate::state::State;

/// Handle textDocument/semanticTokens/full
pub fn handle_full(state: &State, params: &Value, id: Option<RequestId>) -> Response {
    let uri = match params
        .get("textDocument")
        .and_then(|td| td.get("uri"))
        .and_then(|u| u.as_str())
    {
        Some(u) => u.to_string(),
        None => {
            return Response::error(
                id,
                crate::protocol::error_codes::INVALID_PARAMS,
                "Missing textDocument.uri".to_string(),
            );
        }
    };

    let doc = match state.get_document(&uri) {
        Some(d) => d,
        None => {
            return Response::success(id, json!({ "data": [] }));
        }
    };

    let language_id = &doc.language_id;

    // Try external LSP first
    let external_result = {
        let mut proxy = state.lsp_proxy.borrow_mut();
        proxy.request(
            language_id,
            "textDocument/semanticTokens/full",
            json!({
                "textDocument": { "uri": uri }
            }),
        )
    };

    if let Some(ext) = external_result {
        // External LSP returned semantic tokens — use them directly
        return Response::success(id, ext);
    }

    // Fallback: use tree-sitter based semantic tokens
    let lang_id = match logos_parser::LanguageId::from_str(language_id) {
        Some(l) => l,
        None => {
            return Response::success(id, json!({ "data": [] }));
        }
    };

    let mut parser = logos_parser::LanguageParser::new();
    if parser.set_language(lang_id).is_err() {
        return Response::success(id, json!({ "data": [] }));
    }

    let tree = match parser.parse(doc.content(), None) {
        Ok(t) => t,
        Err(_) => {
            return Response::success(id, json!({ "data": [] }));
        }
    };

    let data = logos_parser::semantic_tokens::extract_semantic_tokens(&tree, doc.content(), language_id);

    Response::success(
        id,
        json!({
            "data": data,
        }),
    )
}
