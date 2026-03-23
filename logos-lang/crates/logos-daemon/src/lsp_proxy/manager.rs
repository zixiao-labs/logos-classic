//! LSP proxy manager — manages all external LSP client instances

use std::collections::HashMap;
use std::collections::HashSet;

use std::time::Duration;

use log::{debug, info, warn};
use serde_json::{json, Value};

use super::client::LspClient;
use super::config;

/// Manages all external LSP clients, one per language
pub struct LspProxyManager {
    clients: HashMap<String, Option<LspClient>>,
    root_path: Option<String>,
    /// Languages explicitly disabled by the user (opt-in model)
    disabled_languages: HashSet<String>,
}

impl LspProxyManager {
    pub fn new() -> Self {
        Self {
            clients: HashMap::new(),
            root_path: None,
            disabled_languages: HashSet::new(),
        }
    }

    /// Set the workspace root path (used when spawning new clients)
    pub fn set_root_path(&mut self, path: String) {
        self.root_path = Some(path);
    }

    /// Enable or disable external LSP for a specific language.
    /// When disabled, `ensure_client` will not spawn and any running client is shut down.
    pub fn set_language_enabled(&mut self, language_id: &str, enabled: bool) {
        if enabled {
            self.disabled_languages.remove(language_id);
            info!("External LSP enabled for {}", language_id);
        } else {
            self.disabled_languages.insert(language_id.to_string());
            // Shut down running client if any
            if let Some(client_opt) = self.clients.get_mut(language_id) {
                if let Some(client) = client_opt {
                    info!("Shutting down external LSP for {} (disabled by user)", language_id);
                    client.shutdown();
                }
                *client_opt = None;
            }
            info!("External LSP disabled for {}", language_id);
        }
    }

    /// Check if external LSP is enabled for a language
    pub fn is_language_enabled(&self, language_id: &str) -> bool {
        !self.disabled_languages.contains(language_id)
    }

    /// Ensure a client exists for the given language. Returns a mutable reference
    /// to the client if available. If spawn previously failed, returns None without retrying.
    /// If the child process has died, removes it and tries to respawn once.
    /// If the language is disabled by the user, returns None.
    pub fn ensure_client(&mut self, language_id: &str) -> Option<&mut LspClient> {
        // Check if language is disabled by user
        if self.disabled_languages.contains(language_id) {
            return None;
        }

        let root = match &self.root_path {
            Some(p) => p.clone(),
            None => return None,
        };

        // Check if existing client is dead
        if let Some(existing) = self.clients.get_mut(language_id) {
            if let Some(client) = existing.as_mut() {
                if !client.is_alive() {
                    warn!("External LSP for {} died, will respawn", language_id);
                    self.clients.remove(language_id);
                }
            }
        }

        if !self.clients.contains_key(language_id) {
            let cfg = match config::get_config(language_id) {
                Some(c) => c,
                None => {
                    debug!("No external LSP config for language: {}", language_id);
                    self.clients.insert(language_id.to_string(), None);
                    return None;
                }
            };

            match LspClient::spawn(cfg, &root) {
                Ok(mut client) => {
                    match client.initialize(&root) {
                        Ok(_) => {
                            info!("External LSP initialized for {}", language_id);
                            self.clients
                                .insert(language_id.to_string(), Some(client));
                        }
                        Err(e) => {
                            warn!("Failed to initialize external LSP for {}: {}", language_id, e);
                            self.clients.insert(language_id.to_string(), None);
                        }
                    }
                }
                Err(e) => {
                    info!("External LSP not available for {}: {}", language_id, e);
                    self.clients.insert(language_id.to_string(), None);
                }
            }
        }

        self.clients
            .get_mut(language_id)
            .and_then(|opt| opt.as_mut())
    }

    /// Forward textDocument/didOpen to the external server
    pub fn forward_did_open(&mut self, language_id: &str, uri: &str, text: &str) {
        if let Some(client) = self.ensure_client(language_id) {
            client.send_notification(
                "textDocument/didOpen",
                json!({
                    "textDocument": {
                        "uri": uri,
                        "languageId": language_id,
                        "version": 1,
                        "text": text,
                    }
                }),
            );
        }
    }

    /// Forward textDocument/didChange to the external server (full sync)
    pub fn forward_did_change(&mut self, language_id: &str, uri: &str, text: &str) {
        if let Some(client) = self.ensure_client(language_id) {
            client.send_notification(
                "textDocument/didChange",
                json!({
                    "textDocument": {
                        "uri": uri,
                        "version": 1,
                    },
                    "contentChanges": [{ "text": text }],
                }),
            );
        }
    }

    /// Forward textDocument/didClose to the external server
    pub fn forward_did_close(&mut self, language_id: &str, uri: &str) {
        if let Some(client) = self.ensure_client(language_id) {
            client.send_notification(
                "textDocument/didClose",
                json!({
                    "textDocument": { "uri": uri }
                }),
            );
        }
    }

    /// Proxy a request to the external server for the given language.
    /// Uses a short timeout (5s) to avoid blocking the daemon's main thread.
    pub fn request(&mut self, language_id: &str, method: &str, params: Value) -> Option<Value> {
        let client = self.ensure_client(language_id)?;
        match client.send_request_timeout(method, params, Duration::from_secs(5)) {
            Ok(result) => Some(result),
            Err(e) => {
                debug!("External LSP request {} skipped: {}", method, e);
                None
            }
        }
    }

    /// Drain all clients' notification buffers and return publishDiagnostics notifications
    pub fn collect_diagnostics(&self) -> Vec<Value> {
        let mut all = Vec::new();
        for client in self.clients.values().flatten() {
            for notif in client.take_notifications() {
                if notif.get("method").and_then(|m| m.as_str()) == Some("textDocument/publishDiagnostics") {
                    all.push(notif);
                }
            }
        }
        all
    }

    /// Check if an external LSP client is running for the given language
    pub fn has_client(&self, language_id: &str) -> bool {
        self.clients
            .get(language_id)
            .is_some_and(|opt| opt.is_some())
    }

    /// Get status of all known external LSP clients
    pub fn get_status(&self) -> Vec<(String, &'static str)> {
        let mut result = Vec::new();
        for (lang, client_opt) in &self.clients {
            let status = match client_opt {
                Some(_) => "running",
                None => "unavailable",
            };
            result.push((lang.clone(), status));
        }
        result
    }

    /// Shut down all external LSP clients
    pub fn shutdown_all(&mut self) {
        for (lang, client_opt) in &mut self.clients {
            if let Some(client) = client_opt {
                info!("Shutting down external LSP for {}", lang);
                client.shutdown();
            }
        }
        self.clients.clear();
    }
}

impl Default for LspProxyManager {
    fn default() -> Self {
        Self::new()
    }
}

impl Drop for LspProxyManager {
    fn drop(&mut self) {
        self.shutdown_all();
    }
}
