//! Completion handler

use serde_json::{json, Value};
use logos_core::SymbolKind;

use crate::protocol::{TextDocumentPositionParams, RequestId, Response};
use crate::state::State;
use crate::lsp_proxy::merge;

/// Handle textDocument/completion
pub fn handle(state: &State, params: &Value, id: Option<RequestId>) -> Response {
    let parsed: TextDocumentPositionParams = match serde_json::from_value(params.clone()) {
        Ok(p) => p,
        Err(e) => {
            return Response::error(
                id,
                crate::protocol::error_codes::INVALID_PARAMS,
                format!("Invalid completion params: {}", e),
            );
        }
    };

    let uri = &parsed.text_document.uri;

    let doc = match state.get_document(uri) {
        Some(d) => d,
        None => {
            return Response::success(id, json!({ "isIncomplete": false, "items": [] }));
        }
    };

    let mut completions = Vec::new();

    // Add keyword completions based on language
    let keywords = match doc.language_id.as_str() {
        "python" => logos_parser::python::get_keywords(),
        "go" => logos_parser::go::get_keywords(),
        "rust" => logos_parser::rust_lang::get_keywords(),
        "c" => logos_parser::c::get_keywords(),
        "cpp" => logos_parser::cpp::get_keywords(),
        "java" => logos_parser::java::get_keywords(),
        "javascript" => logos_parser::javascript::get_keywords(),
        "typescript" => logos_parser::typescript::get_keywords(),
        _ => &[],
    };

    for kw in keywords {
        completions.push(json!({
            "label": kw,
            "kind": 14, // Keyword
            "detail": "keyword"
        }));
    }

    // Add symbols from index
    for symbol in state.symbol_index.get_document_symbols(uri) {
        completions.push(json!({
            "label": symbol.name,
            "kind": symbol_kind_to_completion_kind(symbol.kind),
            "detail": format!("{:?}", symbol.kind)
        }));
    }

    // Add symbols from dependency index (Smart mode)
    if let Some(indexer) = state.get_indexer() {
        if let Some(dep_index) = indexer.get_dependency_index() {
            // Get word prefix at cursor for filtering
            let prefix = get_word_prefix(doc, &parsed);
            if !prefix.is_empty() {
                for dep_sym in dep_index.find_by_prefix(&prefix) {
                    completions.push(json!({
                        "label": dep_sym.name,
                        "kind": symbol_kind_to_completion_kind(dep_sym.kind),
                        "detail": format!("{} ({})", dep_sym.package, format!("{:?}", dep_sym.kind)),
                        "documentation": dep_sym.type_signature.as_deref().unwrap_or("")
                    }));
                }
            }
        }
    }

    let internal = json!({
        "isIncomplete": false,
        "items": completions
    });

    // Proxy to external LSP
    let language_id = &doc.language_id;
    let external = state.lsp_proxy.borrow_mut().request(
        language_id,
        "textDocument/completion",
        params.clone(),
    );

    let merged = merge::merge_completion(internal, external);
    Response::success(id, merged)
}

fn symbol_kind_to_completion_kind(kind: SymbolKind) -> u32 {
    match kind {
        SymbolKind::Function | SymbolKind::Method => 3,  // Function
        SymbolKind::Class => 7,       // Class
        SymbolKind::Interface => 8,   // Interface
        SymbolKind::Variable => 6,    // Variable
        SymbolKind::Constant => 21,   // Constant
        SymbolKind::Enum => 13,       // Enum
        SymbolKind::Struct => 22,     // Struct
        SymbolKind::Module => 9,      // Module
        SymbolKind::Property | SymbolKind::Field => 10, // Property
        _ => 1,                       // Text
    }
}

/// Extract the word prefix at the cursor position for completion filtering
fn get_word_prefix(doc: &logos_core::Document, params: &TextDocumentPositionParams) -> String {
    let line = params.position.line as usize;
    let col = params.position.character as usize;

    if let Some(line_text) = doc.content().lines().nth(line) {
        let before_cursor = &line_text[..col.min(line_text.len())];
        // Walk backwards to find word start
        let start = before_cursor
            .rfind(|c: char| !c.is_alphanumeric() && c != '_')
            .map(|i| i + 1)
            .unwrap_or(0);
        before_cursor[start..].to_string()
    } else {
        String::new()
    }
}
