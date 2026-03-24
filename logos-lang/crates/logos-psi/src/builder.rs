//! PSI Builder — constructs PSI tree from tree-sitter AST
//!
//! The builder walks the tree-sitter parse tree and creates PSI nodes.
//! It uses lazy construction: top-level structure is built immediately,
//! but children can be deferred until accessed.

use logos_core::Range;
use tree_sitter::{Node, Tree};

use crate::element::{PsiNode, PsiElementId, PsiElementKind};
use crate::file::PsiFile;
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

    name_node.map(|n| {
        let start = n.start_byte();
        let end = n.end_byte();
        source[start..end].to_string()
    })
}

/// Build a PsiFile from a tree-sitter Tree
pub fn build_psi_file(
    tree: Tree,
    source: String,
    uri: String,
    language_id: String,
) -> PsiFile {
    let mut file = PsiFile::new(tree, source.clone(), uri, language_id);

    // Walk the tree and create PSI nodes
    let root_node = file.tree.root_node();
    build_recursive(&root_node, &source, &mut file.elements, None);

    // Build scope tree from PSI nodes
    build_scope_tree(&file.elements, &mut file.scope_tree);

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
            // Skip unnamed nodes for a cleaner PSI tree (but keep them accessible via AST)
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
    // File-level scope
    if elements.is_empty() {
        return;
    }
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
