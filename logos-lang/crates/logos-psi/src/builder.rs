//! PSI Builder — eagerly constructs the full PSI tree from a tree-sitter AST.
//!
//! The builder walks the entire tree-sitter parse tree and creates all PSI
//! nodes, scopes, and reference links at construction time. This ensures
//! all intelligence features are immediately available after a file is parsed.

use logos_core::Range;
use tree_sitter::{Node, Tree};

use crate::element::{PsiNode, PsiElementId, PsiElementKind};
use crate::file::PsiFile;
use crate::reference::PsiReferenceImpl;
use crate::scope::ScopeTree;

/// Map tree-sitter node kind to PSI element kind
fn map_ts_kind(kind: &str) -> PsiElementKind {
    match kind {
        // Functions
        "function_definition" | "function_declaration" | "arrow_function"
        | "function_item" | "func_literal" => PsiElementKind::Function,

        // Methods
        "method_definition" | "method_declaration" => PsiElementKind::Method,

        // Classes/structs
        "class_declaration" | "class_definition" | "class_specifier" => PsiElementKind::Class,
        "struct_item" | "struct_specifier" => PsiElementKind::Struct,
        "interface_declaration" => PsiElementKind::Interface,
        "enum_item" | "enum_declaration" | "enum_specifier" => PsiElementKind::Enum,

        // Variables
        "variable_declarator" | "variable_declaration" | "let_declaration"
        | "const_declaration" | "assignment_expression" | "short_var_declaration" => {
            PsiElementKind::Variable
        }

        // Parameters
        "parameter" | "formal_parameter" | "formal_parameters"
        | "required_parameter" | "optional_parameter" => PsiElementKind::Parameter,

        // Fields
        "field_declaration" | "field_definition" | "property_declaration" => {
            PsiElementKind::Field
        }

        // Imports/Exports
        "import_statement" | "import_declaration" | "use_declaration"
        | "import_spec" => PsiElementKind::Import,
        "export_statement" | "export_declaration" => PsiElementKind::Export,

        // Blocks
        "block" | "statement_block" | "compound_statement" => PsiElementKind::Block,

        // Statements
        "expression_statement" | "return_statement" | "if_statement"
        | "for_statement" | "while_statement" => PsiElementKind::Statement,

        // Comments
        "comment" | "line_comment" | "block_comment" => PsiElementKind::Comment,

        // Type annotations
        "type_annotation" => PsiElementKind::TypeAnnotation,

        // Identifiers that reference something
        "identifier" | "property_identifier" | "type_identifier" => PsiElementKind::Reference,

        // Literals
        "string" | "number" | "true" | "false" | "null" | "none"
        | "string_literal" | "integer_literal" | "float_literal" => PsiElementKind::Literal,

        _ => PsiElementKind::Other,
    }
}

/// Extract the name from a tree-sitter node (for declarations)
fn extract_name<'a>(node: &Node<'a>, source: &'a str) -> Option<String> {
    // Look for a name child node
    let name_node = node.child_by_field_name("name")
        .or_else(|| node.child_by_field_name("declarator"))
        .or_else(|| {
            // For variable_declarator, the name is often the first identifier child
            if node.kind() == "variable_declarator" {
                node.child_by_field_name("name")
            } else {
                None
            }
        });

    if let Some(n) = name_node {
        let start = n.start_byte();
        let end = n.end_byte();
        return Some(source[start..end].to_string());
    }

    // For identifier/reference nodes, the node text itself is the name
    if matches!(node.kind(), "identifier" | "property_identifier" | "type_identifier") {
        let start = node.start_byte();
        let end = node.end_byte();
        return Some(source[start..end].to_string());
    }

    None
}

/// Build a PsiFile eagerly from a tree-sitter Tree (borrowed).
///
/// All PSI nodes, scopes, and references are constructed immediately.
/// The Tree is only borrowed during construction — the resulting PsiFile
/// is self-contained and does not retain a reference to the Tree.
pub fn build_psi_file(
    tree: &Tree,
    source: String,
    uri: String,
    language_id: String,
) -> PsiFile {
    let mut file = PsiFile::new(source.clone(), uri, language_id);

    // Walk the tree and create PSI nodes
    let root_node = tree.root_node();
    build_recursive(&root_node, &source, &mut file.elements, None);

    // Build scope tree from PSI nodes
    build_scope_tree(&file.elements, &mut file.scope_tree);

    // Also register function/method/class names in scope (they are declarations too)
    register_declarations(&file.elements, &mut file.scope_tree);

    // Register imported names in the file-level scope so they can be resolved
    register_imports(&file.elements, &source, &mut file.scope_tree);

    // Resolve all references through the scope tree
    resolve_references(&file.elements, &file.scope_tree, &mut file.references);

    file
}

/// Recursively build PSI nodes from tree-sitter nodes
fn build_recursive(
    ts_node: &Node,
    source: &str,
    elements: &mut Vec<PsiNode>,
    parent_id: Option<PsiElementId>,
) -> PsiElementId {
    let id = elements.len();
    let kind = map_ts_kind(ts_node.kind());
    let range = Range::from_coords(
        ts_node.start_position().row as u32,
        ts_node.start_position().column as u32,
        ts_node.end_position().row as u32,
        ts_node.end_position().column as u32,
    );

    let mut node = PsiNode::new(id, kind, range, ts_node.kind().to_string());
    node.name = extract_name(ts_node, source);
    node.parent = parent_id;
    node.resolved = true;

    elements.push(node);

    // Build children
    let child_count = ts_node.child_count();
    let mut child_ids = Vec::with_capacity(child_count);

    for i in 0..child_count {
        if let Some(child) = ts_node.child(i) {
            let child_id = build_recursive(&child, source, elements, Some(id));
            child_ids.push(child_id);
        }
    }

    // Update parent with children list
    if let Some(node) = elements.get_mut(id) {
        node.children = child_ids;
    }

    id
}

/// Build scope tree from PSI elements
fn build_scope_tree(elements: &[PsiNode], scope_tree: &mut ScopeTree) {
    if elements.is_empty() {
        return;
    }
    // File-level scope
    let file_range = elements[0].range;
    let file_scope = scope_tree.create_scope(file_range, None);

    // Walk elements and create scopes for scope-creating nodes
    for element in elements {
        match element.kind {
            PsiElementKind::Function
            | PsiElementKind::Method
            | PsiElementKind::Class
            | PsiElementKind::Block => {
                // Find parent scope
                let parent_scope = scope_tree.scope_at(
                    element.range.start.line,
                    element.range.start.column,
                ).unwrap_or(file_scope);

                scope_tree.create_scope(element.range, Some(parent_scope));
            }
            PsiElementKind::Variable | PsiElementKind::Parameter | PsiElementKind::Field => {
                // Declare in enclosing scope
                if let Some(name) = &element.name {
                    let scope_id = scope_tree.scope_at(
                        element.range.start.line,
                        element.range.start.column,
                    ).unwrap_or(file_scope);

                    if let Some(scope) = scope_tree.get_mut(scope_id) {
                        scope.declare(name.clone(), element.id);
                    }
                }
            }
            _ => {}
        }
    }
}

/// Register function, method, class, struct, enum, and interface names as
/// declarations in their enclosing scope so they can be resolved by reference.
fn register_declarations(elements: &[PsiNode], scope_tree: &mut ScopeTree) {
    if scope_tree.scopes.is_empty() {
        return;
    }

    for element in elements {
        match element.kind {
            PsiElementKind::Function
            | PsiElementKind::Method
            | PsiElementKind::Class
            | PsiElementKind::Struct
            | PsiElementKind::Interface
            | PsiElementKind::Enum => {
                if let Some(name) = &element.name {
                    // Register in the parent scope (the scope that contains this declaration)
                    // For a function, this is the scope it's declared in, not the scope it creates
                    let parent_scope = if let Some(parent_id) = element.parent {
                        if let Some(parent_el) = elements.get(parent_id) {
                            scope_tree.scope_at(
                                parent_el.range.start.line,
                                parent_el.range.start.column,
                            )
                        } else {
                            None
                        }
                    } else {
                        Some(0) // file scope
                    };

                    if let Some(scope_id) = parent_scope {
                        if let Some(scope) = scope_tree.get_mut(scope_id) {
                            scope.declare(name.clone(), element.id);
                        }
                    }
                }
            }
            _ => {}
        }
    }
}

/// Register imported names in the file-level scope.
/// This allows references to imported names to be "soft-resolved" (not flagged as errors).
fn register_imports(elements: &[PsiNode], _source: &str, scope_tree: &mut ScopeTree) {
    if scope_tree.scopes.is_empty() {
        return;
    }

    for element in elements {
        if element.kind != PsiElementKind::Import {
            continue;
        }

        // Extract the imported names from the import statement's children
        // Look for Reference-kind children that represent imported identifiers
        for &child_id in &element.children {
            if let Some(child) = elements.get(child_id) {
                if child.kind == PsiElementKind::Reference {
                    if let Some(name) = &child.name {
                        // Register as a synthetic declaration in the file-level scope (scope 0)
                        if let Some(scope) = scope_tree.get_mut(0) {
                            // Only register if not already declared
                            if scope.lookup_local(name).is_none() {
                                scope.declare(name.clone(), child.id);
                            }
                        }
                    }
                }
            }
        }

        // Also handle imports where the import name is in the element's own name
        // e.g., `use_declaration` with name = module path
        if let Some(name) = &element.name {
            // Extract the last segment of the import path
            let import_name = name.rsplit("::").next()
                .or_else(|| name.rsplit('.').next())
                .or_else(|| name.rsplit('/').next())
                .unwrap_or(name);

            if !import_name.is_empty() && import_name != "*" {
                if let Some(scope) = scope_tree.get_mut(0) {
                    if scope.lookup_local(import_name).is_none() {
                        // Use the import element's own ID as the symbol
                        scope.declare(import_name.to_string(), element.id);
                        // Also mark as an import for cross-file resolution
                        scope.declare_import(import_name.to_string(), String::new());
                    }
                }
            }
        }
    }
}

/// Resolve all Reference-kind elements through the scope tree and populate
/// the PsiFile's references list.
fn resolve_references(
    elements: &[PsiNode],
    scope_tree: &ScopeTree,
    references: &mut Vec<PsiReferenceImpl>,
) {
    for element in elements {
        if element.kind != PsiElementKind::Reference {
            continue;
        }
        let name = match &element.name {
            Some(n) => n,
            None => continue,
        };

        let scope_id = scope_tree.scope_at(
            element.range.start.line,
            element.range.start.column,
        );

        let mut reference = PsiReferenceImpl::new(element.id, name.clone());

        if let Some(scope) = scope_id {
            reference.resolved_to = scope_tree.resolve(name, scope);
        }

        // If unresolved, mark as soft — may be a cross-file reference (Phase 3)
        if reference.resolved_to.is_none() {
            reference.soft = true;
        }

        references.push(reference);
    }
}
