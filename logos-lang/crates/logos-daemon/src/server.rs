//! JSON-RPC server implementation

use log::{info, warn, debug};
use serde_json::Value;

use crate::protocol::{Request, Response, error_codes};
use crate::state::State;
use crate::handlers;

/// Language service server
pub struct Server {
    state: State,
    should_exit: bool,
    shutdown_requested: bool,
}

impl Server {
    pub fn new() -> Self {
        Self {
            state: State::new(),
            should_exit: false,
            shutdown_requested: false,
        }
    }

    /// Handle an incoming JSON-RPC message.
    /// `send_notification` is called to emit server-initiated notifications (e.g. progress)
    /// directly to stdout during processing.
    pub fn handle_message(
        &mut self,
        message: &str,
        send_notification: &mut dyn FnMut(&str),
    ) -> Option<String> {
        // Parse the message
        let request: Request = match serde_json::from_str(message) {
            Ok(req) => req,
            Err(e) => {
                warn!("Failed to parse request: {}", e);
                let response = Response::error(
                    None,
                    error_codes::PARSE_ERROR,
                    format!("Parse error: {}", e),
                );
                return Some(serde_json::to_string(&response).unwrap());
            }
        };

        debug!("Handling method: {}", request.method);

        // Dispatch to handler
        let response = self.dispatch(&request, send_notification);

        // If this was a notification (no id), don't send a response
        request.id.as_ref()?;

        Some(serde_json::to_string(&response).unwrap())
    }

    /// Dispatch a request to the appropriate handler
    fn dispatch(
        &mut self,
        request: &Request,
        send_notification: &mut dyn FnMut(&str),
    ) -> Response {
        let id = request.id.clone();

        // Flush pending incremental changes before any language-feature request
        match request.method.as_str() {
            "textDocument/completion" | "textDocument/hover" | "textDocument/definition"
            | "textDocument/references" | "textDocument/documentSymbol" | "workspace/symbol"
            | "textDocument/diagnostic" | "textDocument/prepareCallHierarchy"
            | "textDocument/semanticTokens/full" => {
                self.state.flush_pending_changes();
            }
            _ => {}
        }

        match request.method.as_str() {
            // Lifecycle
            "initialize" => {
                handlers::lifecycle::initialize(&mut self.state, &request.params, id)
            }
            "initialized" => {
                handlers::lifecycle::initialized(&mut self.state);
                Response::null_result(id)
            }
            "shutdown" => {
                self.shutdown_requested = true;
                info!("Shutdown requested");
                Response::null_result(id)
            }
            "exit" => {
                self.should_exit = true;
                info!("Exit requested");
                Response::null_result(id)
            }

            // Document synchronization
            "textDocument/didOpen" => {
                handlers::document::did_open(&mut self.state, &request.params);
                // Proactively publish PSI diagnostics for the opened document
                if let Some(uri) = request.params.get("textDocument")
                    .and_then(|td| td.get("uri"))
                    .and_then(|u| u.as_str())
                {
                    handlers::diagnostics::publish_diagnostics_notification(
                        &self.state, uri, send_notification,
                    );
                }
                Response::null_result(id)
            }
            "textDocument/didChange" => {
                handlers::document::did_change(&mut self.state, &request.params);
                // Proactively publish PSI diagnostics after content change
                // PSI is already rebuilt in state.update_document(), so diagnostics are fresh
                if let Some(uri) = request.params.get("textDocument")
                    .and_then(|td| td.get("uri"))
                    .and_then(|u| u.as_str())
                {
                    handlers::diagnostics::publish_diagnostics_notification(
                        &self.state, uri, send_notification,
                    );
                }
                Response::null_result(id)
            }
            "textDocument/didClose" => {
                handlers::document::did_close(&mut self.state, &request.params);
                Response::null_result(id)
            }

            // Language features
            "textDocument/completion" => {
                handlers::completion::handle(&self.state, &request.params, id)
            }
            "textDocument/definition" => {
                handlers::definition::handle(&self.state, &request.params, id)
            }
            "textDocument/references" => {
                handlers::references::handle(&self.state, &request.params, id)
            }
            "textDocument/hover" => {
                handlers::hover::handle(&self.state, &request.params, id)
            }
            "textDocument/documentSymbol" => {
                handlers::symbols::document_symbols(&self.state, &request.params, id)
            }
            "workspace/symbol" => {
                handlers::symbols::workspace_symbols(&self.state, &request.params, id)
            }
            "textDocument/rename" => {
                handlers::rename::handle(&self.state, &request.params, id)
            }
            "textDocument/prepareRename" => {
                handlers::rename::prepare(&self.state, &request.params, id)
            }

            // Diagnostics
            "textDocument/diagnostic" => {
                handlers::diagnostics::handle(&self.state, &request.params, id)
            }

            // Semantic Tokens
            "textDocument/semanticTokens/full" => {
                handlers::semantic_tokens::handle_full(&self.state, &request.params, id)
            }

            // Refactoring
            "logos/getRefactorActions" => {
                handlers::refactor::get_actions(&self.state, &request.params, id)
            }
            "logos/extractVariable" => {
                handlers::refactor::extract_variable(&self.state, &request.params, id)
            }
            "logos/extractMethod" => {
                handlers::refactor::extract_method(&self.state, &request.params, id)
            }
            "logos/canSafeDelete" => {
                handlers::refactor::can_safe_delete(&self.state, &request.params, id)
            }
            "logos/safeDelete" => {
                handlers::refactor::safe_delete(&self.state, &request.params, id)
            }

            // Analysis
            "logos/getTodoItems" => {
                handlers::analysis::get_todo_items(&self.state, &request.params, id)
            }
            "logos/getAllTodoItems" => {
                handlers::analysis::get_all_todo_items(&self.state, id)
            }
            "logos/getTodoStats" => {
                handlers::analysis::get_todo_stats(&self.state, id)
            }
            "logos/getUnusedSymbols" => {
                handlers::analysis::get_unused_symbols(&self.state, &request.params, id)
            }

            // Call Hierarchy (Smart mode)
            "textDocument/prepareCallHierarchy" => {
                handlers::call_hierarchy::handle_prepare(&self.state, &request.params, id)
            }
            "callHierarchy/incomingCalls" => {
                handlers::call_hierarchy::handle_incoming_calls(&self.state, &request.params, id)
            }
            "callHierarchy/outgoingCalls" => {
                handlers::call_hierarchy::handle_outgoing_calls(&self.state, &request.params, id)
            }

            // Mode switching
            "logos/setMode" => {
                handlers::mode::handle_set_mode(&mut self.state, &request.params, id, send_notification)
            }
            "logos/getMode" => {
                handlers::mode::handle_get_mode(&self.state, &request.params, id)
            }
            "logos/getIndexStats" => {
                handlers::mode::handle_get_index_stats(&self.state, &request.params, id)
            }
            "logos/getExternalLspStatus" => {
                handlers::mode::handle_get_external_lsp_status(&self.state, &request.params, id)
            }
            "logos/setRootPath" => {
                handlers::lifecycle::set_root_path(&mut self.state, &request.params, id)
            }

            // External LSP control (opt-in model)
            "logos/setExternalLspEnabled" => {
                self.handle_set_external_lsp_enabled(&request.params, id)
            }

            // Unknown method
            _ => {
                warn!("Method not found: {}", request.method);
                Response::error(
                    id,
                    error_codes::METHOD_NOT_FOUND,
                    format!("Method not found: {}", request.method),
                )
            }
        }
    }

    /// Check if the server should exit
    pub fn should_exit(&self) -> bool {
        self.should_exit
    }

    /// Handle logos/setExternalLspEnabled request
    fn handle_set_external_lsp_enabled(
        &self,
        params: &Value,
        id: Option<crate::protocol::RequestId>,
    ) -> Response {
        let language = params
            .get("language")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let enabled = params
            .get("enabled")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);

        if language.is_empty() {
            return Response::error(
                id,
                error_codes::INVALID_PARAMS,
                "Missing 'language' parameter".to_string(),
            );
        }

        self.state
            .lsp_proxy
            .borrow_mut()
            .set_language_enabled(language, enabled);

        // If enabling, try to spawn the client immediately
        if enabled {
            let _ = self.state.lsp_proxy.borrow_mut().ensure_client(language);
        }

        info!(
            "External LSP for {} {}",
            language,
            if enabled { "enabled" } else { "disabled" }
        );

        Response::success(
            id,
            serde_json::json!({
                "language": language,
                "enabled": enabled,
                "running": self.state.lsp_proxy.borrow().has_client(language),
            }),
        )
    }

    /// Collect diagnostics from external LSP proxies
    pub fn collect_proxy_diagnostics(&self) -> Vec<Value> {
        self.state.lsp_proxy.borrow().collect_diagnostics()
    }
}

impl Default for Server {
    fn default() -> Self {
        Self::new()
    }
}
