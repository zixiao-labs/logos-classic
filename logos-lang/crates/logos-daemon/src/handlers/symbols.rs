//! Symbol handlers

use serde_json::{json, Value};

use crate::protocol::{DocumentSymbolParams, WorkspaceSymbolParams, RequestId, Response};
use crate::state::State;
use crate::lsp_proxy::merge;

/// Handle textDocument/documentSymbol
pub fn document_symbols(state: &State, params: &Value, id: Option<RequestId>) -> Response {
    let parsed: DocumentSymbolParams = match serde_json::from_value(params.clone()) {
        Ok(p) => p,
        Err(e) => {
            return Response::error(
                id,
                crate::protocol::error_codes::INVALID_PARAMS,
                format!("Invalid documentSymbol params: {}", e),
            );
        }
    };

    let uri = &parsed.text_document.uri;

    let symbols: Vec<_> = state.symbol_index.get_document_symbols(uri)
        .iter()
        .map(|s| {
            json!({
                "name": s.name,
                "kind": s.kind.to_monaco_kind(),
                "range": {
                    "start": {
                        "line": s.range.start.line,
                        "character": s.range.start.column
                    },
                    "end": {
                        "line": s.range.end.line,
                        "character": s.range.end.column
                    }
                },
                "selectionRange": {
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

    let internal = json!(symbols);

    // Proxy to external LSP
    let language_id = state.get_document(uri).map(|d| d.language_id.clone());
    let external = language_id.and_then(|lang| {
        state.lsp_proxy.borrow_mut().request(&lang, "textDocument/documentSymbol", params.clone())
    });

    let merged = merge::merge_document_symbols(internal, external);
    Response::success(id, merged)
}

/// Handle workspace/symbol
pub fn workspace_symbols(state: &State, params: &Value, id: Option<RequestId>) -> Response {
    let parsed: WorkspaceSymbolParams = match serde_json::from_value(params.clone()) {
        Ok(p) => p,
        Err(e) => {
            return Response::error(
                id,
                crate::protocol::error_codes::INVALID_PARAMS,
                format!("Invalid workspaceSymbol params: {}", e),
            );
        }
    };

    let results: Vec<_> = state.symbol_index.search(&parsed.query)
        .iter()
        .map(|s| {
            json!({
                "name": s.name,
                "kind": s.kind.to_monaco_kind(),
                "location": {
                    "uri": s.uri,
                    "range": {
                        "start": {
                            "line": s.range.start.line,
                            "character": s.range.start.column
                        },
                        "end": {
                            "line": s.range.end.line,
                            "character": s.range.end.column
                        }
                    }
                }
            })
        })
        .collect();

    Response::success(id, json!(results))
}
