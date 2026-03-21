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
        if import_path.starts_with("crate::") {
            // crate::module::item → resolve relative to crate root (src/)
            let crate_root = find_crate_root(from_file)?;
            let segments: Vec<&str> = import_path.split("::").skip(1).collect(); // skip "crate"
            return resolve_module_segments(&crate_root, &segments);
        }

        if import_path.starts_with("super::") {
            // super::module → resolve relative to parent directory
            let parent_dir = from_file.parent()?.parent()?; // go up from file, then up one more
            let segments: Vec<&str> = import_path.split("::").skip(1).collect(); // skip "super"
            return resolve_module_segments(parent_dir, &segments);
        }

        if import_path.starts_with("self::") {
            // self::module → resolve relative to current directory
            let current_dir = from_file.parent()?;
            let segments: Vec<&str> = import_path.split("::").skip(1).collect(); // skip "self"
            return resolve_module_segments(current_dir, &segments);
        }

        // External crate imports (std::, tokio::, serde::, etc.) are not resolvable
        // to local files.
        if import_path.contains("::") {
            return None;
        }

        // Simple module name (no ::) — look for sibling file or directory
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

/// Find the crate root directory (the `src/` directory containing lib.rs or main.rs).
/// Walks upward from the given file until it finds a directory containing lib.rs or main.rs.
fn find_crate_root(from_file: &Path) -> Option<&Path> {
    let mut dir = from_file.parent()?;
    loop {
        if dir.join("lib.rs").exists() || dir.join("main.rs").exists() {
            return Some(dir);
        }
        // Check if we're in a `src` directory
        if dir.file_name().and_then(|n| n.to_str()) == Some("src") {
            return Some(dir);
        }
        dir = dir.parent()?;
    }
}

/// Resolve a sequence of module segments to a file path.
/// For `["module", "item"]`, tries `base/module/item.rs`, `base/module/item/mod.rs`,
/// and `base/module.rs` (where "item" might be a symbol, not a module).
fn resolve_module_segments(base: &Path, segments: &[&str]) -> Option<std::path::PathBuf> {
    if segments.is_empty() {
        return None;
    }

    // Try full path: base/seg1/seg2/.../segN.rs
    let full_path: std::path::PathBuf = segments.iter().collect();
    let rs_file = base.join(&full_path).with_extension("rs");
    if rs_file.exists() {
        return Some(rs_file);
    }

    // Try directory: base/seg1/seg2/.../segN/mod.rs
    let mod_file = base.join(&full_path).join("mod.rs");
    if mod_file.exists() {
        return Some(mod_file);
    }

    // The last segment might be an item name (not a module).
    // Try resolving without it: base/seg1/.../segN-1.rs
    if segments.len() > 1 {
        let parent_segments = &segments[..segments.len() - 1];
        let parent_path: std::path::PathBuf = parent_segments.iter().collect();
        let parent_rs = base.join(&parent_path).with_extension("rs");
        if parent_rs.exists() {
            return Some(parent_rs);
        }
        let parent_mod = base.join(&parent_path).join("mod.rs");
        if parent_mod.exists() {
            return Some(parent_mod);
        }
    }

    None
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
    // Walk into the use_declaration's child (the argument after `use` keyword).
    // Possible shapes:
    //   scoped_identifier        – use std::collections::HashMap;
    //   scoped_use_list          – use std::collections::{HashSet, BTreeMap};
    //   use_as_clause            – use std::io::Result as IoResult;
    //   use_wildcard             – use std::fmt::*;
    //   identifier               – use serde;
    let arg = match node.named_child(0) {
        Some(n) => n,
        None => return,
    };

    // Determine the root path prefix and whether this is an external import.
    let full_text = ctx.get_text(&arg);
    let (is_external, package_name) = classify_use_path(&full_text);

    let mut items: Vec<ImportItem> = Vec::new();
    let module_path = collect_use_items(&arg, ctx, &mut items);

    // If no specific items were collected (e.g. plain `scoped_identifier`), treat
    // the last segment as the imported item.
    if items.is_empty() && !module_path.is_empty() {
        let last_segment = module_path.rsplit("::").next().unwrap_or(&module_path).to_string();
        items.push(ImportItem {
            name: last_segment,
            alias: None,
            is_type: false,
        });
    }

    if module_path.is_empty() && items.is_empty() {
        return;
    }

    ctx.result.imports.push(ImportInfo {
        module_path,
        items,
        is_type_only: false,
        location: node_to_range(node),
        is_external,
        package_name,
    });
}

/// Classify a use path to determine if it's an external crate import.
/// Returns (is_external, package_name).
fn classify_use_path(path: &str) -> (bool, Option<String>) {
    if path.starts_with("crate::") || path.starts_with("self::") || path.starts_with("super::") {
        // Crate-internal import
        (false, None)
    } else if path.starts_with("std::") || path.starts_with("core::") || path.starts_with("alloc::") {
        // Standard library — technically external but well-known
        let pkg = path.split("::").next().unwrap_or(path);
        (true, Some(pkg.to_string()))
    } else {
        // External crate (e.g. serde, tokio, etc.)
        let pkg = path.split("::").next().unwrap_or(path);
        if pkg == "crate" || pkg == "self" || pkg == "super" {
            (false, None)
        } else {
            (true, Some(pkg.to_string()))
        }
    }
}

/// Recursively collect import items from a use-tree node.
/// Returns the module path prefix for the import.
fn collect_use_items(node: &Node, ctx: &AnalysisContext, items: &mut Vec<ImportItem>) -> String {
    match node.kind() {
        "scoped_identifier" => {
            // e.g. std::collections::HashMap — the full path is the module_path,
            // the last identifier is the item.
            ctx.get_text(node)
        }
        "identifier" | "crate" | "super" | "self" => {
            ctx.get_text(node)
        }
        "scoped_use_list" => {
            // e.g. std::collections::{HashSet, BTreeMap}
            // Has a path child (scoped_identifier or identifier) and a use_list child.
            let mut prefix = String::new();
            let mut list_node = None;
            for i in 0..node.named_child_count() {
                if let Some(child) = node.named_child(i) {
                    match child.kind() {
                        "use_list" => list_node = Some(child),
                        _ => prefix = ctx.get_text(&child),
                    }
                }
            }
            if let Some(list) = list_node {
                collect_use_list(&list, ctx, &prefix, items);
            }
            prefix
        }
        "use_as_clause" => {
            // e.g. std::io::Result as IoResult
            // First named child is the path, second named child is the alias identifier.
            let mut path = String::new();
            let mut alias = None;
            for i in 0..node.named_child_count() {
                if let Some(child) = node.named_child(i) {
                    if i == 0 {
                        path = ctx.get_text(&child);
                    } else {
                        alias = Some(ctx.get_text(&child));
                    }
                }
            }
            let last_segment = path.rsplit("::").next().unwrap_or(&path).to_string();
            items.push(ImportItem {
                name: last_segment,
                alias,
                is_type: false,
            });
            path
        }
        "use_wildcard" => {
            // e.g. std::fmt::*
            // First named child is the path prefix.
            let mut prefix = String::new();
            for i in 0..node.named_child_count() {
                if let Some(child) = node.named_child(i) {
                    prefix = ctx.get_text(&child);
                }
            }
            items.push(ImportItem {
                name: "*".to_string(),
                alias: None,
                is_type: false,
            });
            prefix
        }
        _ => {
            ctx.get_text(node)
        }
    }
}

/// Collect items from a `use_list` node (the `{A, B, C}` part).
fn collect_use_list(node: &Node, ctx: &AnalysisContext, prefix: &str, items: &mut Vec<ImportItem>) {
    for i in 0..node.named_child_count() {
        if let Some(child) = node.named_child(i) {
            match child.kind() {
                "identifier" => {
                    items.push(ImportItem {
                        name: ctx.get_text(&child),
                        alias: None,
                        is_type: false,
                    });
                }
                "use_as_clause" => {
                    let mut name = String::new();
                    let mut alias = None;
                    for j in 0..child.named_child_count() {
                        if let Some(inner) = child.named_child(j) {
                            if j == 0 {
                                name = ctx.get_text(&inner);
                            } else {
                                alias = Some(ctx.get_text(&inner));
                            }
                        }
                    }
                    items.push(ImportItem {
                        name,
                        alias,
                        is_type: false,
                    });
                }
                "scoped_use_list" => {
                    // Nested use list, e.g. {fmt::{self, Display}, io}
                    let mut sub_items: Vec<ImportItem> = Vec::new();
                    let sub_prefix = collect_use_items(&child, ctx, &mut sub_items);
                    // Prefix the nested items with the combined path
                    let full_prefix = if prefix.is_empty() {
                        sub_prefix
                    } else {
                        format!("{}::{}", prefix, sub_prefix)
                    };
                    for item in sub_items {
                        // Qualify the item name with the nested prefix for clarity
                        let _ = &full_prefix; // already recorded in module_path
                        items.push(item);
                    }
                }
                "use_wildcard" => {
                    items.push(ImportItem {
                        name: "*".to_string(),
                        alias: None,
                        is_type: false,
                    });
                }
                "self" => {
                    items.push(ImportItem {
                        name: "self".to_string(),
                        alias: None,
                        is_type: false,
                    });
                }
                _ => {}
            }
        }
    }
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
            type_expr: name.clone(),
            nullable: false,
            type_params: lifetimes,
            return_type: None,
            param_types: Vec::new(),
        });
    }

    let struct_sym = builder.build();
    let struct_id = struct_sym.id;
    ctx.result.symbols.push(struct_sym);

    // Extract struct fields from field_declaration_list
    for i in 0..node.named_child_count() {
        if let Some(child) = node.named_child(i) {
            if child.kind() == "field_declaration_list" {
                extract_struct_fields(&child, ctx, struct_id, &name);
            }
        }
    }
}

/// Extract individual field declarations from a field_declaration_list.
fn extract_struct_fields(list_node: &Node, ctx: &mut AnalysisContext, parent_id: SymbolId, parent_name: &str) {
    for i in 0..list_node.named_child_count() {
        if let Some(field_node) = list_node.named_child(i) {
            if field_node.kind() != "field_declaration" {
                continue;
            }

            // Find the field name (field_identifier)
            let field_name_node = match find_child_by_kind(&field_node, "field_identifier") {
                Some(n) => n,
                None => continue,
            };
            let field_name = ctx.get_text(&field_name_node);

            // Determine field visibility
            let field_vis = extract_visibility(&field_node, ctx);

            // Extract field type — find the type node (comes after the `:`)
            let field_type = extract_field_type(&field_node, ctx);

            let field_exported = matches!(field_vis, Visibility::Public);
            let location = make_location(&ctx.uri, node_to_range(&field_node), node_to_range(&field_name_node));
            let mut builder = SymbolBuilder::new(field_name.clone(), SymbolKind::Field, location)
                .parent(parent_id)
                .exported(field_exported)
                .visibility(field_vis)
                .qualified_name(ctx.qualified_name(&format!("{}::{}", parent_name, field_name)));

            if let Some(type_info) = field_type {
                builder = builder.type_info(type_info);
            }

            ctx.result.symbols.push(builder.build());
        }
    }
}

/// Find the first child with a given kind.
fn find_child_by_kind<'a>(node: &'a Node<'a>, kind: &str) -> Option<Node<'a>> {
    for i in 0..node.child_count() {
        if let Some(child) = node.child(i) {
            if child.kind() == kind {
                return Some(child);
            }
        }
    }
    None
}

/// Extract visibility from a node that may have a visibility_modifier child.
fn extract_visibility(node: &Node, ctx: &AnalysisContext) -> Visibility {
    if let Some(vis_node) = find_child_by_kind(node, "visibility_modifier") {
        let vis_text = ctx.get_text(&vis_node);
        if vis_text.contains("pub(crate)") || vis_text.contains("pub(super)") {
            Visibility::Internal
        } else if vis_text.starts_with("pub") {
            Visibility::Public
        } else {
            Visibility::Private
        }
    } else {
        Visibility::Private
    }
}

/// Extract a type expression from a field_declaration node.
/// The type is the last named child that is a type node (after the `:`).
fn extract_field_type(field_node: &Node, ctx: &AnalysisContext) -> Option<TypeInfo> {
    // In tree-sitter-rust, the type child in a field_declaration is accessed by field name "type"
    if let Some(type_node) = field_node.child_by_field_name("type") {
        let type_text = ctx.get_text(&type_node);
        return Some(TypeInfo::simple(type_text));
    }

    // Fallback: find a type-like node after field_identifier
    let mut found_name = false;
    for i in 0..field_node.named_child_count() {
        if let Some(child) = field_node.named_child(i) {
            if child.kind() == "field_identifier" {
                found_name = true;
                continue;
            }
            if found_name {
                let type_text = ctx.get_text(&child);
                return Some(TypeInfo::simple(type_text));
            }
        }
    }
    None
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

    // Resolve the implementing type's SymbolId — check both structs and enums
    let type_symbol_id = ctx.result.symbols.iter()
        .find(|s| s.name == type_name && (s.kind == SymbolKind::Struct || s.kind == SymbolKind::Enum))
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
    let enum_id = push_symbol(ctx, name.clone(), SymbolKind::Enum, node, &name_node, exported);

    // Extract enum variants from enum_variant_list
    for i in 0..node.named_child_count() {
        if let Some(child) = node.named_child(i) {
            if child.kind() == "enum_variant_list" {
                extract_enum_variants(&child, ctx, enum_id, &name);
            }
        }
    }
}

/// Extract individual variant declarations from an enum_variant_list.
fn extract_enum_variants(list_node: &Node, ctx: &mut AnalysisContext, parent_id: SymbolId, parent_name: &str) {
    for i in 0..list_node.named_child_count() {
        if let Some(variant_node) = list_node.named_child(i) {
            if variant_node.kind() != "enum_variant" {
                continue;
            }

            // The variant name is an identifier child
            let variant_name_node = match find_child_by_kind(&variant_node, "identifier") {
                Some(n) => n,
                None => continue,
            };
            let variant_name = ctx.get_text(&variant_name_node);

            let location = make_location(&ctx.uri, node_to_range(&variant_node), node_to_range(&variant_name_node));
            let builder = SymbolBuilder::new(variant_name.clone(), SymbolKind::EnumMember, location)
                .parent(parent_id)
                .exported(false)
                .visibility(Visibility::Public) // enum variants inherit enum's visibility
                .qualified_name(ctx.qualified_name(&format!("{}::{}", parent_name, variant_name)));

            ctx.result.symbols.push(builder.build());
        }
    }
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

    #[test]
    fn rust_use_parses_scoped_identifier() {
        let adapter = RustAdapter::new().unwrap();
        let src = "use std::collections::HashMap;\n";
        let result = adapter.analyze("file:///test.rs", src);
        assert_eq!(result.imports.len(), 1);
        let imp = &result.imports[0];
        assert_eq!(imp.module_path, "std::collections::HashMap");
        assert_eq!(imp.items.len(), 1);
        assert_eq!(imp.items[0].name, "HashMap");
        assert!(imp.is_external, "std should be external");
        assert_eq!(imp.package_name.as_deref(), Some("std"));
    }

    #[test]
    fn rust_use_parses_use_list() {
        let adapter = RustAdapter::new().unwrap();
        let src = "use std::collections::{HashSet, BTreeMap};\n";
        let result = adapter.analyze("file:///test.rs", src);
        assert_eq!(result.imports.len(), 1);
        let imp = &result.imports[0];
        assert_eq!(imp.module_path, "std::collections");
        assert_eq!(imp.items.len(), 2);
        assert!(imp.items.iter().any(|i| i.name == "HashSet"));
        assert!(imp.items.iter().any(|i| i.name == "BTreeMap"));
        assert!(imp.is_external);
    }

    #[test]
    fn rust_use_parses_alias() {
        let adapter = RustAdapter::new().unwrap();
        let src = "use std::io::Result as IoResult;\n";
        let result = adapter.analyze("file:///test.rs", src);
        assert_eq!(result.imports.len(), 1);
        let imp = &result.imports[0];
        assert_eq!(imp.items.len(), 1);
        assert_eq!(imp.items[0].name, "Result");
        assert_eq!(imp.items[0].alias.as_deref(), Some("IoResult"));
    }

    #[test]
    fn rust_use_parses_wildcard() {
        let adapter = RustAdapter::new().unwrap();
        let src = "use std::fmt::*;\n";
        let result = adapter.analyze("file:///test.rs", src);
        assert_eq!(result.imports.len(), 1);
        let imp = &result.imports[0];
        assert!(imp.items.iter().any(|i| i.name == "*"), "should have wildcard import");
        assert_eq!(imp.module_path, "std::fmt");
    }

    #[test]
    fn rust_use_crate_path_not_external() {
        let adapter = RustAdapter::new().unwrap();
        let src = "use crate::module::Item;\n";
        let result = adapter.analyze("file:///test.rs", src);
        assert_eq!(result.imports.len(), 1);
        let imp = &result.imports[0];
        assert!(!imp.is_external, "crate:: should not be external");
        assert!(imp.package_name.is_none());
        assert_eq!(imp.items[0].name, "Item");
    }

    #[test]
    fn rust_use_super_self_not_external() {
        let adapter = RustAdapter::new().unwrap();
        let src = "use super::other::Thing;\nuse self::inner::Stuff;\n";
        let result = adapter.analyze("file:///test.rs", src);
        assert_eq!(result.imports.len(), 2);
        for imp in &result.imports {
            assert!(!imp.is_external, "super:: and self:: should not be external");
        }
    }

    #[test]
    fn rust_use_external_crate() {
        let adapter = RustAdapter::new().unwrap();
        let src = "use serde::{Serialize, Deserialize};\n";
        let result = adapter.analyze("file:///test.rs", src);
        assert_eq!(result.imports.len(), 1);
        let imp = &result.imports[0];
        assert!(imp.is_external);
        assert_eq!(imp.package_name.as_deref(), Some("serde"));
        assert_eq!(imp.items.len(), 2);
        assert!(imp.items.iter().any(|i| i.name == "Serialize"));
        assert!(imp.items.iter().any(|i| i.name == "Deserialize"));
    }

    #[test]
    fn rust_struct_field_extraction() {
        let adapter = RustAdapter::new().unwrap();
        let src = r#"
pub struct User {
    pub name: String,
    pub(crate) age: u32,
    email: Option<String>,
}
"#;
        let result = adapter.analyze("file:///test.rs", src);

        // Should have the struct itself
        let user = result.symbols.iter().find(|s| s.name == "User" && s.kind == SymbolKind::Struct);
        assert!(user.is_some(), "should have User struct");
        let user_id = user.unwrap().id;

        // Should have 3 fields
        let fields: Vec<_> = result.symbols.iter()
            .filter(|s| s.kind == SymbolKind::Field && s.parent == Some(user_id))
            .collect();
        assert_eq!(fields.len(), 3, "should have 3 fields, got: {:?}", fields.iter().map(|f| &f.name).collect::<Vec<_>>());

        // Check field names
        assert!(fields.iter().any(|f| f.name == "name"), "should have 'name' field");
        assert!(fields.iter().any(|f| f.name == "age"), "should have 'age' field");
        assert!(fields.iter().any(|f| f.name == "email"), "should have 'email' field");

        // Check visibility
        let name_field = fields.iter().find(|f| f.name == "name").unwrap();
        assert_eq!(name_field.visibility, Visibility::Public);

        let age_field = fields.iter().find(|f| f.name == "age").unwrap();
        assert_eq!(age_field.visibility, Visibility::Internal, "pub(crate) should be Internal");

        let email_field = fields.iter().find(|f| f.name == "email").unwrap();
        assert_eq!(email_field.visibility, Visibility::Private);

        // Check type info
        let name_ti = name_field.type_info.as_ref().expect("name should have type_info");
        assert_eq!(name_ti.type_expr, "String");

        let age_ti = age_field.type_info.as_ref().expect("age should have type_info");
        assert_eq!(age_ti.type_expr, "u32");

        let email_ti = email_field.type_info.as_ref().expect("email should have type_info");
        assert_eq!(email_ti.type_expr, "Option<String>");
    }

    #[test]
    fn rust_enum_variant_extraction() {
        let adapter = RustAdapter::new().unwrap();
        let src = r#"
pub enum Color {
    Red,
    Green(u8),
    Blue { intensity: f64 },
}
"#;
        let result = adapter.analyze("file:///test.rs", src);

        // Should have the enum itself
        let color = result.symbols.iter().find(|s| s.name == "Color" && s.kind == SymbolKind::Enum);
        assert!(color.is_some(), "should have Color enum");
        let color_id = color.unwrap().id;

        // Should have 3 variants
        let variants: Vec<_> = result.symbols.iter()
            .filter(|s| s.kind == SymbolKind::EnumMember && s.parent == Some(color_id))
            .collect();
        assert_eq!(variants.len(), 3, "should have 3 variants, got: {:?}", variants.iter().map(|v| &v.name).collect::<Vec<_>>());

        assert!(variants.iter().any(|v| v.name == "Red"), "should have Red variant");
        assert!(variants.iter().any(|v| v.name == "Green"), "should have Green variant");
        assert!(variants.iter().any(|v| v.name == "Blue"), "should have Blue variant");
    }

    #[test]
    fn rust_impl_links_methods_to_struct() {
        let adapter = RustAdapter::new().unwrap();
        let src = r#"
pub struct Point {
    x: f64,
    y: f64,
}

impl Point {
    pub fn new(x: f64, y: f64) -> Self { Point { x, y } }
    pub fn distance(&self) -> f64 { (self.x * self.x + self.y * self.y).sqrt() }
}
"#;
        let result = adapter.analyze("file:///test.rs", src);

        let point = result.symbols.iter().find(|s| s.name == "Point" && s.kind == SymbolKind::Struct)
            .expect("should have Point struct");
        let point_id = point.id;

        // Methods should be parented to the struct
        let new_method = result.symbols.iter().find(|s| s.name == "new" && s.kind == SymbolKind::Method)
            .expect("should have 'new' method");
        assert_eq!(new_method.parent, Some(point_id), "new() should be parented to Point");

        let distance_method = result.symbols.iter().find(|s| s.name == "distance" && s.kind == SymbolKind::Method)
            .expect("should have 'distance' method");
        assert_eq!(distance_method.parent, Some(point_id), "distance() should be parented to Point");
    }

    #[test]
    fn rust_impl_links_methods_to_enum() {
        let adapter = RustAdapter::new().unwrap();
        let src = r#"
pub enum Direction {
    North,
    South,
    East,
    West,
}

impl Direction {
    pub fn is_horizontal(&self) -> bool {
        matches!(self, Direction::East | Direction::West)
    }
}
"#;
        let result = adapter.analyze("file:///test.rs", src);

        let direction = result.symbols.iter().find(|s| s.name == "Direction" && s.kind == SymbolKind::Enum)
            .expect("should have Direction enum");
        let direction_id = direction.id;

        // Variants should be parented to the enum
        let variants: Vec<_> = result.symbols.iter()
            .filter(|s| s.kind == SymbolKind::EnumMember && s.parent == Some(direction_id))
            .collect();
        assert_eq!(variants.len(), 4, "should have 4 variants");

        // Method should be parented to the enum
        let method = result.symbols.iter().find(|s| s.name == "is_horizontal" && s.kind == SymbolKind::Method)
            .expect("should have 'is_horizontal' method");
        assert_eq!(method.parent, Some(direction_id), "method should be parented to Direction enum");
    }

    #[test]
    fn rust_resolve_import_crate_path() {
        use std::fs;
        let adapter = RustAdapter::new().unwrap();

        // Create a temporary crate structure
        let tmp = std::env::temp_dir().join("logos_test_resolve_crate");
        let _ = fs::remove_dir_all(&tmp);
        let src_dir = tmp.join("src");
        let module_dir = src_dir.join("module");
        fs::create_dir_all(&module_dir).unwrap();
        fs::write(src_dir.join("lib.rs"), "mod module;").unwrap();
        fs::write(src_dir.join("module.rs"), "pub struct Item;").unwrap();
        fs::write(module_dir.join("mod.rs"), "pub mod sub;").unwrap();

        let from_file = src_dir.join("main.rs");
        fs::write(&from_file, "").unwrap();

        // crate::module should resolve to src/module.rs
        let resolved = adapter.resolve_import(&from_file, "crate::module");
        assert!(resolved.is_some(), "crate::module should resolve");
        assert!(resolved.unwrap().ends_with("module.rs"));

        // crate::module::Item — "Item" is a symbol, should resolve to module.rs
        let resolved = adapter.resolve_import(&from_file, "crate::module::Item");
        assert!(resolved.is_some(), "crate::module::Item should resolve to module.rs");

        // Clean up
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn rust_resolve_import_super_path() {
        use std::fs;
        let adapter = RustAdapter::new().unwrap();

        let tmp = std::env::temp_dir().join("logos_test_resolve_super");
        let _ = fs::remove_dir_all(&tmp);
        let src_dir = tmp.join("src");
        let sub_dir = src_dir.join("sub");
        fs::create_dir_all(&sub_dir).unwrap();
        fs::write(src_dir.join("lib.rs"), "").unwrap();
        fs::write(src_dir.join("sibling.rs"), "pub fn hello() {}").unwrap();

        let from_file = sub_dir.join("child.rs");
        fs::write(&from_file, "").unwrap();

        // super::sibling should resolve to src/sibling.rs
        let resolved = adapter.resolve_import(&from_file, "super::sibling");
        assert!(resolved.is_some(), "super::sibling should resolve");
        assert!(resolved.unwrap().ends_with("sibling.rs"));

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn rust_resolve_import_self_path() {
        use std::fs;
        let adapter = RustAdapter::new().unwrap();

        let tmp = std::env::temp_dir().join("logos_test_resolve_self");
        let _ = fs::remove_dir_all(&tmp);
        let src_dir = tmp.join("src");
        fs::create_dir_all(&src_dir).unwrap();
        fs::write(src_dir.join("lib.rs"), "").unwrap();
        fs::write(src_dir.join("inner.rs"), "pub struct Stuff;").unwrap();

        let from_file = src_dir.join("lib.rs");

        // self::inner should resolve to src/inner.rs
        let resolved = adapter.resolve_import(&from_file, "self::inner");
        assert!(resolved.is_some(), "self::inner should resolve");
        assert!(resolved.unwrap().ends_with("inner.rs"));

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn rust_resolve_import_external_returns_none() {
        let adapter = RustAdapter::new().unwrap();
        let from_file = Path::new("/fake/src/lib.rs");

        // External crate imports should return None
        assert!(adapter.resolve_import(from_file, "serde::Serialize").is_none());
        assert!(adapter.resolve_import(from_file, "tokio::runtime::Runtime").is_none());
        assert!(adapter.resolve_import(from_file, "std::collections::HashMap").is_none());
    }
}

