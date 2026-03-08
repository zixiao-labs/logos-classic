//! Rust Language Adapter
//!
//! Pragmatic indexer for Rust:
//! - Symbols: fn/struct/enum/trait/type/mod/const/static
//! - Imports: use declarations (best-effort string extraction)
//! - Exports: inferred from `pub` visibility (best-effort)
//! - Calls: call_expression (best-effort)

use crate::adapter::{AnalysisResult, CallInfo, ImportInfo, ImportItem, LanguageAdapter, SymbolBuilder, TypeRelation, make_location};
use crate::symbol_table::{SymbolId, TypeInfo, Visibility};
use logos_core::{Position, Range, SymbolKind};
use std::path::Path;
use tree_sitter::{Node, Parser, Tree};

pub struct RustAdapter {
    parser: std::sync::Mutex<Parser>,
}

impl RustAdapter {
    pub fn new() -> Result<Self, String> {
        let mut parser = Parser::new();
        parser
            .set_language(&tree_sitter_rust::LANGUAGE.into())
            .map_err(|e| format!("Failed to set Rust language: {}", e))?;
        Ok(Self {
            parser: std::sync::Mutex::new(parser),
        })
    }

    fn parse(&self, source: &str) -> Option<Tree> {
        let mut parser = self.parser.lock().ok()?;
        parser.parse(source, None)
    }
}

impl LanguageAdapter for RustAdapter {
    fn language_id(&self) -> &str {
        "rust"
    }

    fn file_extensions(&self) -> &[&str] {
        &["rs"]
    }

    fn analyze(&self, uri: &str, source: &str) -> AnalysisResult {
        let tree = match self.parse(source) {
            Some(t) => t,
            None => return AnalysisResult::default(),
        };

        let mut ctx = AnalysisContext {
            uri: uri.to_string(),
            source,
            result: AnalysisResult::default(),
            scope_stack: Vec::new(),
            in_impl: false,
        };

        analyze_node(&tree.root_node(), &mut ctx);
        ctx.result
    }

    fn resolve_import(&self, from_file: &Path, import_path: &str) -> Option<std::path::PathBuf> {
        // Crate-relative and module paths cannot be resolved to files
        if import_path.contains("::")
            || import_path.starts_with("crate")
            || import_path.starts_with("super")
            || import_path.starts_with("self")
        {
            return None;
        }
        let parent_dir = from_file.parent()?;
        let rs_file = parent_dir.join(format!("{}.rs", import_path));
        if rs_file.exists() {
            return Some(rs_file);
        }
        let mod_file = parent_dir.join(import_path).join("mod.rs");
        if mod_file.exists() {
            return Some(mod_file);
        }
        None
    }
}

struct AnalysisContext<'a> {
    uri: String,
    source: &'a str,
    result: AnalysisResult,
    scope_stack: Vec<ScopeInfo>,
    in_impl: bool,
}

struct ScopeInfo {
    symbol_id: SymbolId,
    name: String,
}

impl<'a> AnalysisContext<'a> {
    fn get_text(&self, node: &Node) -> String {
        self.source[node.byte_range()].to_string()
    }

    fn current_scope(&self) -> Option<&ScopeInfo> {
        self.scope_stack.last()
    }

    fn qualified_name(&self, name: &str) -> String {
        if self.scope_stack.is_empty() {
            name.to_string()
        } else {
            let prefix: Vec<_> = self.scope_stack.iter().map(|s| s.name.as_str()).collect();
            format!("{}::{}", prefix.join("::"), name)
        }
    }
}

fn has_pub_modifier(node: &Node, ctx: &AnalysisContext) -> bool {
    // best-effort: scan immediate children for "pub"
    for i in 0..node.child_count() {
        if let Some(ch) = node.child(i) {
            if ctx.get_text(&ch) == "pub" {
                return true;
            }
        }
    }
    false
}

fn analyze_node(node: &Node, ctx: &mut AnalysisContext) {
    match node.kind() {
        "use_declaration" => analyze_use(node, ctx),

        "function_item" => analyze_fn(node, ctx),
        "impl_item" => analyze_impl(node, ctx),
        "struct_item" => analyze_struct(node, ctx),
        "enum_item" => analyze_enum(node, ctx),
        "trait_item" => analyze_trait(node, ctx),
        "type_item" => analyze_type_alias(node, ctx),
        "mod_item" => analyze_mod(node, ctx),
        "const_item" => analyze_const(node, ctx),
        "static_item" => analyze_static(node, ctx),

        "call_expression" => analyze_call(node, ctx),

        _ => {
            for i in 0..node.named_child_count() {
                if let Some(child) = node.named_child(i) {
                    analyze_node(&child, ctx);
                }
            }
        }
    }
}

fn analyze_use(node: &Node, ctx: &mut AnalysisContext) {
    // `use foo::bar as baz;`
    // In Rust grammar, the tree can be nested. We'll grab the whole text as module_path.
    let text = ctx.get_text(node);
    let module_path = text
        .trim()
        .trim_start_matches("use")
        .trim_end_matches(';')
        .trim()
        .to_string();
    if module_path.is_empty() {
        return;
    }
    ctx.result.imports.push(ImportInfo {
        module_path: module_path.clone(),
        items: vec![ImportItem {
            name: module_path,
            alias: None,
            is_type: false,
        }],
        is_type_only: false,
        location: node_to_range(node),
    });
}

fn push_symbol(ctx: &mut AnalysisContext, name: String, kind: SymbolKind, node: &Node, name_node: &Node, exported: bool) -> SymbolId {
    let visibility = if exported { Visibility::Public } else { Visibility::Private };
    let location = make_location(&ctx.uri, node_to_range(node), node_to_range(name_node));
    let sym = SymbolBuilder::new(name.clone(), kind, location)
        .parent(ctx.current_scope().map(|s| s.symbol_id).unwrap_or(SymbolId(0)))
        .exported(exported)
        .visibility(visibility)
        .qualified_name(ctx.qualified_name(&name))
        .build();
    let id = sym.id;
    ctx.result.symbols.push(sym);
    id
}

fn analyze_fn(node: &Node, ctx: &mut AnalysisContext) {
    let name_node = match node.child_by_field_name("name") {
        Some(n) => n,
        None => return,
    };
    let name = ctx.get_text(&name_node);
    let exported = has_pub_modifier(node, ctx);
    let id = push_symbol(ctx, name.clone(), SymbolKind::Function, node, &name_node, exported);
    if let Some(body) = node.child_by_field_name("body") {
        ctx.scope_stack.push(ScopeInfo { symbol_id: id, name });
        analyze_node(&body, ctx);
        ctx.scope_stack.pop();
    }
}

fn analyze_struct(node: &Node, ctx: &mut AnalysisContext) {
    let name_node = match node.child_by_field_name("name") {
        Some(n) => n,
        None => return,
    };
    let name = ctx.get_text(&name_node);
    let exported = has_pub_modifier(node, ctx);

    // Extract lifetime parameters
    let mut lifetimes: Vec<String> = Vec::new();
    if let Some(type_params) = node.child_by_field_name("type_parameters") {
        for i in 0..type_params.named_child_count() {
            if let Some(param) = type_params.named_child(i) {
                if param.kind() == "lifetime_parameter" {
                    // lifetime_parameter has a "lifetime" child
                    for j in 0..param.named_child_count() {
                        if let Some(lt) = param.named_child(j) {
                            if lt.kind() == "lifetime" {
                                lifetimes.push(ctx.get_text(&lt));
                            }
                        }
                    }
                }
            }
        }
    }

    let visibility = if exported { Visibility::Public } else { Visibility::Private };
    let location = make_location(&ctx.uri, node_to_range(node), node_to_range(&name_node));
    let mut builder = SymbolBuilder::new(name.clone(), SymbolKind::Struct, location)
        .parent(ctx.current_scope().map(|s| s.symbol_id).unwrap_or(SymbolId(0)))
        .exported(exported)
        .visibility(visibility)
        .qualified_name(ctx.qualified_name(&name));

    if !lifetimes.is_empty() {
        builder = builder.type_info(TypeInfo {
            type_expr: name,
            nullable: false,
            type_params: lifetimes,
            return_type: None,
            param_types: Vec::new(),
        });
    }

    ctx.result.symbols.push(builder.build());
}

fn analyze_impl(node: &Node, ctx: &mut AnalysisContext) {
    let type_node = match node.child_by_field_name("type") {
        Some(n) => n,
        None => return,
    };
    let type_name = ctx.get_text(&type_node);

    // Check for trait impl: impl TraitName for TypeName
    if let Some(trait_node) = node.child_by_field_name("trait") {
        let trait_name = ctx.get_text(&trait_node);
        ctx.result.type_relations.push(TypeRelation {
            child_name: type_name.clone(),
            parent_name: trait_name,
            is_implements: true,
            location: node_to_range(node),
        });
    }

    // Resolve the implementing type's SymbolId
    let type_symbol_id = ctx.result.symbols.iter()
        .find(|s| s.name == type_name && s.kind == SymbolKind::Struct)
        .map(|s| s.id)
        .unwrap_or_else(SymbolId::new);

    ctx.scope_stack.push(ScopeInfo { symbol_id: type_symbol_id, name: type_name });
    ctx.in_impl = true;

    if let Some(body) = node.child_by_field_name("body") {
        for i in 0..body.named_child_count() {
            if let Some(child) = body.named_child(i) {
                match child.kind() {
                    "function_item" => analyze_fn_as_method(&child, ctx),
                    "const_item" => analyze_const(&child, ctx),
                    _ => {}
                }
            }
        }
    }

    ctx.in_impl = false;
    ctx.scope_stack.pop();
}

fn analyze_fn_as_method(node: &Node, ctx: &mut AnalysisContext) {
    let name_node = match node.child_by_field_name("name") {
        Some(n) => n,
        None => return,
    };
    let name = ctx.get_text(&name_node);
    let exported = has_pub_modifier(node, ctx);
    let id = push_symbol(ctx, name.clone(), SymbolKind::Method, node, &name_node, exported);
    if let Some(body) = node.child_by_field_name("body") {
        ctx.scope_stack.push(ScopeInfo { symbol_id: id, name });
        analyze_node(&body, ctx);
        ctx.scope_stack.pop();
    }
}

fn analyze_enum(node: &Node, ctx: &mut AnalysisContext) {
    let name_node = match node.child_by_field_name("name") {
        Some(n) => n,
        None => return,
    };
    let name = ctx.get_text(&name_node);
    let exported = has_pub_modifier(node, ctx);
    let _ = push_symbol(ctx, name, SymbolKind::Enum, node, &name_node, exported);
}

fn analyze_trait(node: &Node, ctx: &mut AnalysisContext) {
    let name_node = match node.child_by_field_name("name") {
        Some(n) => n,
        None => return,
    };
    let name = ctx.get_text(&name_node);
    let exported = has_pub_modifier(node, ctx);
    let _ = push_symbol(ctx, name, SymbolKind::Interface, node, &name_node, exported);
}

fn analyze_type_alias(node: &Node, ctx: &mut AnalysisContext) {
    let name_node = match node.child_by_field_name("name") {
        Some(n) => n,
        None => return,
    };
    let name = ctx.get_text(&name_node);
    let exported = has_pub_modifier(node, ctx);
    // logos-core 没有 TypeAlias：这里用 Class 表示 type alias
    let _ = push_symbol(ctx, name, SymbolKind::Class, node, &name_node, exported);
}

fn analyze_mod(node: &Node, ctx: &mut AnalysisContext) {
    let name_node = match node.child_by_field_name("name") {
        Some(n) => n,
        None => return,
    };
    let name = ctx.get_text(&name_node);
    let exported = has_pub_modifier(node, ctx);
    let id = push_symbol(ctx, name.clone(), SymbolKind::Module, node, &name_node, exported);
    if let Some(body) = node.child_by_field_name("body") {
        ctx.scope_stack.push(ScopeInfo { symbol_id: id, name });
        for i in 0..body.named_child_count() {
            if let Some(child) = body.named_child(i) {
                analyze_node(&child, ctx);
            }
        }
        ctx.scope_stack.pop();
    }
}

fn analyze_const(node: &Node, ctx: &mut AnalysisContext) {
    let name_node = match node.child_by_field_name("name") {
        Some(n) => n,
        None => return,
    };
    let name = ctx.get_text(&name_node);
    let exported = has_pub_modifier(node, ctx);
    let _ = push_symbol(ctx, name, SymbolKind::Constant, node, &name_node, exported);
}

fn analyze_static(node: &Node, ctx: &mut AnalysisContext) {
    let name_node = match node.child_by_field_name("name") {
        Some(n) => n,
        None => return,
    };
    let name = ctx.get_text(&name_node);
    let exported = has_pub_modifier(node, ctx);
    let _ = push_symbol(ctx, name, SymbolKind::Variable, node, &name_node, exported);
}

fn analyze_call(node: &Node, ctx: &mut AnalysisContext) {
    if let Some(function) = node.child_by_field_name("function") {
        let text = ctx.get_text(&function);
        #[allow(clippy::double_ended_iterator_last)]
        let callee_name = text.split("::").last().unwrap_or(&text).split('.').next_back().unwrap_or(&text).to_string();
        let qualified = if text.contains("::") || text.contains('.') {
            Some(text)
        } else {
            None
        };
        ctx.result.calls.push(CallInfo {
            callee_name,
            qualified_name: qualified,
            location: node_to_range(node),
            is_constructor: false,
        });
    }
}

fn node_to_range(node: &Node) -> Range {
    let start = node.start_position();
    let end = node.end_position();
    Range {
        start: Position {
            line: start.row as u32,
            column: start.column as u32,
        },
        end: Position {
            line: end.row as u32,
            column: end.column as u32,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rust_basic_symbols_imports_calls() {
        let adapter = RustAdapter::new().unwrap();
        let src = r#"
use std::collections::HashMap;

pub struct User {
  pub name: String,
}

impl User {
  pub fn greet(&self) {
    helper();
  }
}

fn helper() {}

pub const MAX: usize = 10;
"#;
        let result = adapter.analyze("file:///test.rs", src);
        assert!(result.imports.len() >= 1);
        assert!(result.symbols.iter().any(|s| s.name == "User" && s.exported));
        assert!(result.symbols.iter().any(|s| s.name == "helper"));
        assert!(result.calls.len() >= 1);
    }

    #[test]
    fn rust_impl_methods_and_trait_impl() {
        let adapter = RustAdapter::new().unwrap();
        let src = r#"
use std::fmt;

pub struct Foo {
    x: i32,
}

impl Foo {
    pub fn new(x: i32) -> Self { Foo { x } }
    fn private_method(&self) {}
}

impl fmt::Display for Foo {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.x)
    }
}
"#;
        let result = adapter.analyze("file:///test.rs", src);
        assert!(result.symbols.iter().any(|s| s.name == "new" && s.kind == SymbolKind::Method), "should have Method 'new'");
        assert!(result.symbols.iter().any(|s| s.name == "private_method" && s.kind == SymbolKind::Method));
        assert!(result.type_relations.iter().any(|r| r.child_name == "Foo" && r.parent_name.contains("Display")), "should have trait impl relation");
    }

    #[test]
    fn rust_lifetime_in_type_info() {
        let adapter = RustAdapter::new().unwrap();
        let src = r#"
pub struct Wrapper<'a> {
    data: &'a str,
}
"#;
        let result = adapter.analyze("file:///test.rs", src);
        let wrapper = result.symbols.iter().find(|s| s.name == "Wrapper").expect("Wrapper struct");
        let ti = wrapper.type_info.as_ref().expect("should have type_info");
        assert!(!ti.type_params.is_empty(), "should have lifetime params");
    }
}

