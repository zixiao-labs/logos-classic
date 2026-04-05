//! Hover handler — enhanced with PSI type info and Smart mode symbols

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
    let line = parsed.position.line;
    let col = parsed.position.character;
    let position = Position::new(line, col);

    // Try PSI-based hover first (scope-aware, richer info)
    let internal = if let Some(hover) = try_psi_hover(state, uri, line, col) {
        hover
    } else if let Some(hover) = try_smart_hover(state, uri, line, col) {
        // Smart mode: try SmartSymbol with type info, docs, qualified name
        hover
    } else if let Some(symbol) = state.symbol_index.find_at_position(uri, position) {
        // Fallback: basic symbol index hover
        json!({
            "contents": {
                "kind": "markdown",
                "value": format!("**{}** ({:?})", symbol.name, symbol.kind)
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

/// PSI-based hover: resolve through scope tree and show declaration info
fn try_psi_hover(state: &State, uri: &str, line: u32, col: u32) -> Option<Value> {
    let psi_file = state.get_psi_file(uri)?;

    // Find the element at cursor
    let element = psi_file.element_at_offset(line, col)?;

    // If it's a reference, resolve to the definition
    let target_id = if element.kind == logos_psi::element::PsiElementKind::Reference {
        psi_file.resolve_at_offset(line, col)?
    } else {
        element.id
    };

    let target = psi_file.get_element(target_id)?;
    let name = target.name.as_deref()?;

    let mut hover_parts: Vec<String> = Vec::new();

    // Build kind label
    let kind_label = format!("{:?}", target.kind);
    hover_parts.push(format!("**{}** *{}*", name, kind_label.to_lowercase()));

    // Include type info if available
    if let Some(ref type_info) = target.type_info {
        hover_parts.push(format!("\n```\n{}\n```", type_info));
    }

    // Check Smart mode for richer info
    if let Some(indexer) = state.get_indexer() {
        let index = indexer.get_index();
        // Search by name and URI to find the matching SmartSymbol
        let smart_symbols = index.symbols.find_by_name(name);
        for sym in &smart_symbols {
            if sym.location.uri == uri {
                    // Qualified name
                    if sym.qualified_name != name {
                        hover_parts.push(format!("\n\n*{}*", sym.qualified_name));
                    }
                    // Visibility
                    hover_parts.push(format!("\n\nVisibility: `{:?}`", sym.visibility));
                    // Type expression
                    if let Some(ref ti) = sym.type_info {
                        if !ti.type_expr.is_empty() {
                            hover_parts.push(format!("\n\nType: `{}`", ti.type_expr));
                        }
                        // Function signature
                        if !ti.param_types.is_empty() || ti.return_type.is_some() {
                            let params: Vec<String> = ti.param_types.iter()
                                .map(|p| p.type_expr.clone())
                                .collect();
                            let ret = ti.return_type.as_ref()
                                .map(|r| r.type_expr.as_str())
                                .unwrap_or("void");
                            hover_parts.push(format!("\n\n```\nfn({}) -> {}\n```", params.join(", "), ret));
                        }
                    }
                    // Documentation
                    if let Some(ref doc) = sym.documentation {
                        hover_parts.push(format!("\n\n---\n{}", doc));
                    }
                    break;
                }
            }
        }

    if hover_parts.is_empty() {
        return None;
    }

    Some(json!({
        "contents": {
            "kind": "markdown",
            "value": hover_parts.join("")
        },
        "range": {
            "start": {
                "line": element.range.start.line,
                "character": element.range.start.column
            },
            "end": {
                "line": element.range.end.line,
                "character": element.range.end.column
            }
        }
    }))
}

/// Smart mode hover: look up SmartSymbol by position for richer info
fn try_smart_hover(state: &State, uri: &str, line: u32, col: u32) -> Option<Value> {
    let indexer = state.get_indexer()?;
    let index = indexer.get_index();

    // Get all symbols in this file and find one at this position
    let file_symbols = index.symbols.get_file_symbols(uri);
    if file_symbols.is_empty() {
        return None;
    }
    let position = Position::new(line, col);

    for sym in &file_symbols {
        let sr = &sym.location.selection_range;
        if position.line >= sr.start.line && position.line <= sr.end.line
            && (position.line != sr.start.line || position.column >= sr.start.column)
            && (position.line != sr.end.line || position.column <= sr.end.column)
        {
            let mut hover_text = format!("**{}** *{:?}*", sym.name, sym.kind);

            if sym.qualified_name != sym.name {
                hover_text.push_str(&format!("\n\n*{}*", sym.qualified_name));
            }

            hover_text.push_str(&format!("\n\nVisibility: `{:?}`", sym.visibility));

            if let Some(ref ti) = sym.type_info {
                if !ti.type_expr.is_empty() {
                    hover_text.push_str(&format!("\n\nType: `{}`", ti.type_expr));
                }
                if !ti.param_types.is_empty() || ti.return_type.is_some() {
                    let params: Vec<String> = ti.param_types.iter()
                        .map(|p| p.type_expr.clone())
                        .collect();
                    let ret = ti.return_type.as_ref()
                        .map(|r| r.type_expr.as_str())
                        .unwrap_or("void");
                    hover_text.push_str(&format!("\n\n```\nfn({}) -> {}\n```", params.join(", "), ret));
                }
            } else {
                // Fallback: check per-file TypeContext for inferred type
                if let Some(inferred_type) = index.get_type_for_symbol(uri, &sym.name) {
                    let type_str = format!("{:?}", inferred_type);
                    if type_str != "Unknown" {
                        hover_text.push_str(&format!("\n\nInferred type: `{}`", type_str));
                    }
                }
            }

            if let Some(ref doc) = sym.documentation {
                hover_text.push_str(&format!("\n\n---\n{}", doc));
            }

            return Some(json!({
                "contents": {
                    "kind": "markdown",
                    "value": hover_text
                },
                "range": {
                    "start": {
                        "line": sr.start.line,
                        "character": sr.start.column
                    },
                    "end": {
                        "line": sr.end.line,
                        "character": sr.end.column
                    }
                }
            }));
        }
    }

    None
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
