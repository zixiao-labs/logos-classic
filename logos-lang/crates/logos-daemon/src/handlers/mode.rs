//! Mode switching handler
//!
//! Handles switching between Basic and Smart intelligence modes.

use serde_json::{json, Value};

use crate::protocol::{RequestId, Response, SetModeParams};
use crate::state::State;
use super::diagnostics;

/// Handle logos/setMode
pub fn handle_set_mode(
    state: &mut State,
    params: &Value,
    id: Option<RequestId>,
    send_notification: &mut dyn FnMut(&str),
) -> Response {
    let params: SetModeParams = match serde_json::from_value(params.clone()) {
        Ok(p) => p,
        Err(e) => {
            return Response::error(
                id,
                crate::protocol::error_codes::INVALID_PARAMS,
                format!("Invalid setMode params: {}", e),
            );
        }
    };

    match params.mode.as_str() {
        "basic" => {
            state.enable_basic_mode();
            log::info!("Switched to Basic mode");
            Response::success(id, json!({ "mode": "basic" }))
        }
        "smart" => {
            // Create a progress callback that emits JSON-RPC notifications
            let mut notify = |event: logos_index::IndexingProgressEvent| {
                let notification = json!({
                    "jsonrpc": "2.0",
                    "method": "logos/indexingProgress",
                    "params": {
                        "phase": event.phase,
                        "currentFile": event.current_file,
                        "processedFiles": event.processed_files,
                        "totalFiles": event.total_files,
                        "percentage": event.percentage,
                        "message": match event.phase {
                            "scanning" => format!("Scanning project files..."),
                            "indexing" => format!("Indexing: {} ({}/{})",
                                event.current_file.rsplit('/').next().unwrap_or(&event.current_file),
                                event.processed_files + 1,
                                event.total_files),
                            "ready" => format!("Indexing complete ({} files)", event.total_files),
                            _ => String::new(),
                        }
                    }
                });
                let json_str = serde_json::to_string(&notification).unwrap();
                send_notification(&json_str);
            };

            match state.enable_smart_mode(&mut notify) {
                Ok(()) => {
                    log::info!("Switched to Smart mode");
                    // Publish diagnostics for all open documents now that indexing is complete
                    diagnostics::publish_all_open_diagnostics(state, send_notification);
                    Response::success(id, json!({ "mode": "smart" }))
                }
                Err(e) => {
                    log::error!("Failed to enable Smart mode: {}", e);
                    Response::error(
                        id,
                        crate::protocol::error_codes::INTERNAL_ERROR,
                        format!("Failed to enable Smart mode: {}", e),
                    )
                }
            }
        }
        _ => Response::error(
            id,
            crate::protocol::error_codes::INVALID_PARAMS,
            format!("Invalid mode: {}. Expected 'basic' or 'smart'", params.mode),
        ),
    }
}

/// Handle logos/getMode
pub fn handle_get_mode(state: &State, _params: &Value, id: Option<RequestId>) -> Response {
    let mode = if state.is_smart_mode() { "smart" } else { "basic" };
    Response::success(id, json!({ "mode": mode }))
}

/// Handle logos/getIndexStats
pub fn handle_get_index_stats(state: &State, _params: &Value, id: Option<RequestId>) -> Response {
    if let Some(indexer) = state.get_indexer() {
        let index = indexer.get_index();
        Response::success(
            id,
            json!({
                "symbolCount": index.symbols.len(),
                "callSiteCount": index.call_graph.len(),
                "fileCount": index.dependencies.file_count(),
            }),
        )
    } else {
        Response::success(
            id,
            json!({
                "symbolCount": state.symbol_index.symbol_count(),
                "callSiteCount": 0,
                "fileCount": 0,
            }),
        )
    }
}

/// Handle logos/getExternalLspStatus
pub fn handle_get_external_lsp_status(state: &State, _params: &Value, id: Option<RequestId>) -> Response {
    let proxy = state.lsp_proxy.borrow();
    let servers: Vec<Value> = proxy.get_status().into_iter().map(|(lang, status)| {
        json!({
            "languageId": lang,
            "status": status,
        })
    }).collect();
    Response::success(id, json!({ "servers": servers }))
}
