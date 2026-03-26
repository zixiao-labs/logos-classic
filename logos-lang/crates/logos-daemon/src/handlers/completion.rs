//! Completion handler — scope-aware, context-sensitive completion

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
    let line = parsed.position.line;
    let col = parsed.position.character;

    let doc = match state.get_document(uri) {
        Some(d) => d,
        None => {
            return Response::success(id, json!({ "isIncomplete": false, "items": [] }));
        }
    };

    let prefix = get_word_prefix(doc, &parsed);
    let mut completions = Vec::new();
    let mut seen_names = std::collections::HashSet::new();

    // 1. PSI scope-aware completions (highest priority — local/visible symbols)
    if let Some(psi_file) = state.get_psi_file(uri) {
        let visible = psi_file.visible_symbols_at(line, col);
        for (name, symbol_id) in &visible {
            if !prefix.is_empty() && !name.starts_with(&prefix) {
                continue;
            }
            if !seen_names.insert(name.clone()) {
                continue;
            }

            let mut item = json!({
                "label": name,
                "sortText": format!("0_{}", name), // Highest priority
            });

            // Enrich with PSI element info
            if let Some(element) = psi_file.get_element(*symbol_id) {
                item["kind"] = json!(psi_kind_to_completion_kind(element.kind));
                item["detail"] = json!(format!("{:?}", element.kind).to_lowercase());
                if let Some(ref type_info) = element.type_info {
                    item["documentation"] = json!(type_info);
                }
            }

            completions.push(item);
        }
    }

    // 2. Smart mode: symbols from the project index (medium priority)
    if let Some(indexer) = state.get_indexer() {
        let index = indexer.get_index();
        let file_symbols = index.symbols.get_file_symbols(uri);
        for sym in &file_symbols {
            if !prefix.is_empty() && !sym.name.starts_with(&prefix) {
                continue;
            }
            if !seen_names.insert(sym.name.clone()) {
                continue;
            }

            let mut item = json!({
                "label": sym.name,
                "kind": symbol_kind_to_completion_kind(sym.kind),
                "detail": format!("{:?}", sym.kind),
                "sortText": format!("1_{}", sym.name), // Medium priority
            });

            // Enrich with type info
            if let Some(ref ti) = sym.type_info {
                if !ti.type_expr.is_empty() {
                    item["detail"] = json!(format!("{}: {}", format!("{:?}", sym.kind), ti.type_expr));
                }
                if !ti.param_types.is_empty() || ti.return_type.is_some() {
                    let params: Vec<String> = ti.param_types.iter()
                        .map(|p| p.type_expr.clone())
                        .collect();
                    let ret = ti.return_type.as_ref()
                        .map(|r| r.type_expr.as_str())
                        .unwrap_or("void");
                    item["documentation"] = json!(format!("fn({}) -> {}", params.join(", "), ret));
                }
            }

            if let Some(ref doc) = sym.documentation {
                item["documentation"] = json!(doc);
            }

            completions.push(item);
        }

        // Dependency symbols
        if let Some(dep_index) = indexer.get_dependency_index() {
            if !prefix.is_empty() {
                for dep_sym in dep_index.find_by_prefix(&prefix) {
                    if !seen_names.insert(dep_sym.name.clone()) {
                        continue;
                    }
                    completions.push(json!({
                        "label": dep_sym.name,
                        "kind": symbol_kind_to_completion_kind(dep_sym.kind),
                        "detail": format!("{} ({:?})", dep_sym.package, dep_sym.kind),
                        "documentation": dep_sym.type_signature.as_deref().unwrap_or(""),
                        "sortText": format!("3_{}", dep_sym.name), // Lower priority
                    }));
                }
            }
        }
    } else {
        // Basic mode fallback: document symbols from flat index
        for symbol in state.symbol_index.get_document_symbols(uri) {
            if !prefix.is_empty() && !symbol.name.starts_with(&prefix) {
                continue;
            }
            if !seen_names.insert(symbol.name.clone()) {
                continue;
            }
            completions.push(json!({
                "label": symbol.name,
                "kind": symbol_kind_to_completion_kind(symbol.kind),
                "detail": format!("{:?}", symbol.kind),
                "sortText": format!("1_{}", symbol.name),
            }));
        }
    }

    // 3. Keyword completions (lowest priority)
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
        if !prefix.is_empty() && !kw.starts_with(&prefix) {
            continue;
        }
        if seen_names.insert(kw.to_string()) {
            completions.push(json!({
                "label": kw,
                "kind": 14, // Keyword
                "detail": "keyword",
                "sortText": format!("9_{}", kw), // Lowest priority
            }));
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

/// Map PSI element kind to LSP completion item kind
fn psi_kind_to_completion_kind(kind: logos_psi::element::PsiElementKind) -> u32 {
    use logos_psi::element::PsiElementKind;
    match kind {
        PsiElementKind::Function => 3,   // Function
        PsiElementKind::Method => 2,     // Method
        PsiElementKind::Class => 7,      // Class
        PsiElementKind::Struct => 22,    // Struct
        PsiElementKind::Interface => 8,  // Interface
        PsiElementKind::Enum => 13,      // Enum
        PsiElementKind::Variable => 6,   // Variable
        PsiElementKind::Parameter => 6,  // Variable
        PsiElementKind::Field => 5,      // Field
        PsiElementKind::Import => 9,     // Module
        _ => 1,                          // Text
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
