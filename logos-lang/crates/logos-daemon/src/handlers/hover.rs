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
    } else if let Some(dep_hover) = try_dependency_hover(state, uri, position) {
        dep_hover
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

/// Try to provide hover info from the dependency index
fn try_dependency_hover(state: &State, uri: &str, position: Position) -> Option<Value> {
    let doc = state.get_document(uri)?;
    let indexer = state.get_indexer()?;
    let dep_index = indexer.get_dependency_index()?;

    // Get the word at cursor position
    let line = position.line as usize;
    let col = position.column as usize;
    let line_text = doc.content().lines().nth(line)?;

    // Find word boundaries
    let bytes = line_text.as_bytes();
    let mut start = col;
    let mut end = col;
    while start > 0 && (bytes[start - 1] as char).is_alphanumeric() || (start > 0 && bytes[start - 1] == b'_') {
        start -= 1;
    }
    while end < bytes.len() && ((bytes[end] as char).is_alphanumeric() || bytes[end] == b'_') {
        end += 1;
    }

    if start >= end {
        return None;
    }

    let word = &line_text[start..end];
    let matches = dep_index.find_by_name(word);
    let dep_sym = matches.first()?;

    let mut hover_text = format!("**{}** ({:?})", dep_sym.name, dep_sym.kind);
    hover_text.push_str(&format!("\n\n*from `{}`*", dep_sym.package));
    if let Some(ref sig) = dep_sym.type_signature {
        hover_text.push_str(&format!("\n\n```\n{}\n```", sig));
    }

    Some(json!({
        "contents": {
            "kind": "markdown",
            "value": hover_text
        }
    }))
}
