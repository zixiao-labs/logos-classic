//! Single LSP client — manages one external language server child process

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{self, SyncSender};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use log::{debug, error, info, warn};
use serde_json::{json, Value};

use super::config::ExternalServerConfig;

/// An LSP client connected to one external language server
pub struct LspClient {
    child: Child,
    stdin: std::process::ChildStdin,
    pending_requests: Arc<Mutex<HashMap<i64, SyncSender<Value>>>>,
    notification_buffer: Arc<Mutex<Vec<Value>>>,
    next_id: i64,
    _reader_thread: JoinHandle<()>,
}

impl LspClient {
    /// Spawn an external LSP server from the given config.
    /// Returns Err if the binary is not found or the process fails to start.
    pub fn spawn(config: &ExternalServerConfig, root_path: &str) -> Result<Self, String> {
        let bin_path = which::which(config.command)
            .map_err(|_| format!("{} not found in PATH", config.command))?;

        info!(
            "Spawning external LSP: {} {} (root: {})",
            config.command,
            config.args.join(" "),
            root_path
        );

        let mut child = Command::new(bin_path)
            .args(config.args)
            .current_dir(root_path)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Failed to spawn {}: {}", config.command, e))?;

        let stdin = child.stdin.take().ok_or("Failed to take stdin")?;
        let stdout = child.stdout.take().ok_or("Failed to take stdout")?;
        let stderr = child.stderr.take();

        // Log stderr in a background thread
        if let Some(stderr) = stderr {
            let cmd_name = config.command.to_string();
            thread::spawn(move || {
                let reader = BufReader::new(stderr);
                for line in reader.lines() {
                    match line {
                        Ok(line) if !line.is_empty() => {
                            debug!("[{}:stderr] {}", cmd_name, line);
                        }
                        Err(_) => break,
                        _ => {}
                    }
                }
            });
        }

        let pending_requests: Arc<Mutex<HashMap<i64, SyncSender<Value>>>> =
            Arc::new(Mutex::new(HashMap::new()));
        let notification_buffer: Arc<Mutex<Vec<Value>>> = Arc::new(Mutex::new(Vec::new()));

        let pending_clone = Arc::clone(&pending_requests);
        let notif_clone = Arc::clone(&notification_buffer);

        let reader_thread = thread::spawn(move || {
            reader_loop(stdout, pending_clone, notif_clone);
        });

        Ok(Self {
            child,
            stdin,
            pending_requests,
            notification_buffer,
            next_id: 1,
            _reader_thread: reader_thread,
        })
    }

    /// Send LSP initialize request and initialized notification
    pub fn initialize(&mut self, root_path: &str) -> Result<Value, String> {
        let root_uri = format!("file://{}", root_path);
        let params = json!({
            "processId": std::process::id(),
            "rootPath": root_path,
            "rootUri": root_uri,
            "capabilities": {
                "textDocument": {
                    "semanticTokens": {
                        "dynamicRegistration": false,
                        "requests": { "full": true },
                        "tokenTypes": logos_parser::semantic_tokens::TOKEN_TYPES,
                        "tokenModifiers": logos_parser::semantic_tokens::TOKEN_MODIFIERS,
                        "formats": ["relative"],
                        "multilineTokenSupport": false,
                    }
                }
            },
        });

        let result = self.send_request("initialize", params)?;

        self.send_notification("initialized", json!({}));

        Ok(result)
    }

    /// Send a JSON-RPC request and wait for the response with custom timeout
    pub fn send_request_timeout(&mut self, method: &str, params: Value, timeout: Duration) -> Result<Value, String> {
        let id = self.next_id;
        self.next_id += 1;

        let message = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params,
        });

        let (tx, rx) = mpsc::sync_channel::<Value>(1);

        {
            let mut pending = self.pending_requests.lock().unwrap();
            pending.insert(id, tx);
        }

        self.write_message(&message)?;

        match rx.recv_timeout(timeout) {
            Ok(response) => Ok(response),
            Err(_) => {
                let mut pending = self.pending_requests.lock().unwrap();
                pending.remove(&id);
                Err(format!("Timeout waiting for response to {} (id={})", method, id))
            }
        }
    }

    /// Send a JSON-RPC request with the default timeout (60s, for initialize)
    pub fn send_request(&mut self, method: &str, params: Value) -> Result<Value, String> {
        self.send_request_timeout(method, params, Duration::from_secs(60))
    }

    /// Send a JSON-RPC notification (no response expected)
    pub fn send_notification(&mut self, method: &str, params: Value) {
        let message = json!({
            "jsonrpc": "2.0",
            "method": method,
            "params": params,
        });

        if let Err(e) = self.write_message(&message) {
            warn!("Failed to send notification {}: {}", method, e);
        }
    }

    /// Drain all buffered server-initiated notifications
    pub fn take_notifications(&self) -> Vec<Value> {
        let mut buffer = self.notification_buffer.lock().unwrap();
        std::mem::take(&mut *buffer)
    }

    /// Check if the child process is still alive
    pub fn is_alive(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    /// Shut down the external server gracefully
    pub fn shutdown(&mut self) {
        debug!("Shutting down external LSP client");

        // Send shutdown request (best-effort, ignore errors)
        let _ = self.send_request("shutdown", Value::Null);
        self.send_notification("exit", Value::Null);

        // Give it a moment, then kill
        let _ = self.child.kill();
        let _ = self.child.wait();
    }

    fn write_message(&mut self, message: &Value) -> Result<(), String> {
        let body = serde_json::to_string(message)
            .map_err(|e| format!("Failed to serialize message: {}", e))?;
        let header = format!("Content-Length: {}\r\n\r\n", body.len());

        self.stdin
            .write_all(header.as_bytes())
            .and_then(|_| self.stdin.write_all(body.as_bytes()))
            .and_then(|_| self.stdin.flush())
            .map_err(|e| format!("Failed to write to LSP stdin: {}", e))
    }
}

impl Drop for LspClient {
    fn drop(&mut self) {
        let _ = self.child.kill();
    }
}

/// Background reader loop: parses Content-Length framed messages from the server's
/// stdout and dispatches responses to pending request channels or buffers notifications.
fn reader_loop(
    stdout: std::process::ChildStdout,
    pending: Arc<Mutex<HashMap<i64, SyncSender<Value>>>>,
    notifications: Arc<Mutex<Vec<Value>>>,
) {
    let mut reader = BufReader::new(stdout);

    loop {
        // Read Content-Length header
        let content_length = match read_content_length(&mut reader) {
            Ok(Some(len)) => len,
            Ok(None) => {
                debug!("External LSP stdout closed");
                break;
            }
            Err(e) => {
                error!("Error reading LSP header: {}", e);
                break;
            }
        };

        // Read body
        let mut body = vec![0u8; content_length];
        if let Err(e) = reader.read_exact(&mut body) {
            error!("Error reading LSP body: {}", e);
            break;
        }

        let body = match String::from_utf8(body) {
            Ok(s) => s,
            Err(e) => {
                error!("Invalid UTF-8 from LSP: {}", e);
                continue;
            }
        };

        let msg: Value = match serde_json::from_str(&body) {
            Ok(v) => v,
            Err(e) => {
                error!("Invalid JSON from LSP: {}", e);
                continue;
            }
        };

        // Dispatch: if it has an "id" field, it's a response; otherwise a notification
        if let Some(id) = msg.get("id").and_then(|v| v.as_i64()) {
            let result_or_error = if msg.get("error").is_some() {
                Value::Null
            } else {
                msg.get("result").cloned().unwrap_or(Value::Null)
            };

            let sender = {
                let mut p = pending.lock().unwrap();
                p.remove(&id)
            };

            if let Some(tx) = sender {
                let _ = tx.send(result_or_error);
            }
        } else {
            // Server-initiated notification
            let mut buf = notifications.lock().unwrap();
            buf.push(msg);
        }
    }
}

/// Read headers until empty line, extract Content-Length
fn read_content_length<R: BufRead>(reader: &mut R) -> Result<Option<usize>, String> {
    let mut content_length: Option<usize> = None;
    let mut line = String::new();

    loop {
        line.clear();
        let bytes_read = reader
            .read_line(&mut line)
            .map_err(|e| format!("IO error: {}", e))?;

        if bytes_read == 0 {
            return Ok(None); // EOF
        }

        let trimmed = line.trim();
        if trimmed.is_empty() {
            break;
        }

        if let Some(value) = trimmed.strip_prefix("Content-Length: ") {
            content_length = value.parse().ok();
        }
    }

    content_length
        .map(Some)
        .ok_or_else(|| "Missing Content-Length header".to_string())
}
