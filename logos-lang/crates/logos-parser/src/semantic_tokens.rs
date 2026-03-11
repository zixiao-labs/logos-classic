//! Semantic Tokens — map tree-sitter AST nodes to LSP semantic token types.
//!
//! This module traverses a tree-sitter parse tree and produces an array of
//! semantic tokens in the LSP delta-encoded format:
//!   [deltaLine, deltaStartChar, length, tokenType, tokenModifiers]

use tree_sitter::{Node, Tree};

/// LSP SemanticTokenType indices (must match the legend sent to the client)
pub mod token_types {
    pub const COMMENT: u32 = 0;
    pub const KEYWORD: u32 = 1;
    pub const STRING: u32 = 2;
    pub const NUMBER: u32 = 3;
    pub const REGEXP: u32 = 4;
    pub const TYPE: u32 = 5;
    pub const CLASS: u32 = 6;
    pub const INTERFACE: u32 = 7;
    pub const ENUM: u32 = 8;
    pub const ENUM_MEMBER: u32 = 9;
    pub const FUNCTION: u32 = 10;
    pub const METHOD: u32 = 11;
    pub const MACRO: u32 = 12;
    pub const VARIABLE: u32 = 13;
    pub const PARAMETER: u32 = 14;
    pub const PROPERTY: u32 = 15;
    pub const NAMESPACE: u32 = 16;
    pub const DECORATOR: u32 = 17;
    pub const OPERATOR: u32 = 18;
}

/// LSP SemanticTokenModifier bit flags
pub mod token_modifiers {
    pub const DECLARATION: u32 = 1 << 0;
    pub const DEFINITION: u32 = 1 << 1;
    pub const READONLY: u32 = 1 << 2;
    pub const STATIC: u32 = 1 << 3;
    pub const DEPRECATED: u32 = 1 << 4;
    pub const ASYNC: u32 = 1 << 5;
    pub const DEFAULT_LIBRARY: u32 = 1 << 6;
}

/// The canonical legend arrays (must be sent in initialize result / handler response)
pub const TOKEN_TYPES: &[&str] = &[
    "comment",
    "keyword",
    "string",
    "number",
    "regexp",
    "type",
    "class",
    "interface",
    "enum",
    "enumMember",
    "function",
    "method",
    "macro",
    "variable",
    "parameter",
    "property",
    "namespace",
    "decorator",
    "operator",
];

pub const TOKEN_MODIFIERS: &[&str] = &[
    "declaration",
    "definition",
    "readonly",
    "static",
    "deprecated",
    "async",
    "defaultLibrary",
];

/// A single raw semantic token (before delta-encoding)
#[derive(Debug, Clone)]
struct RawToken {
    line: u32,
    start_char: u32,
    length: u32,
    token_type: u32,
    token_modifiers: u32,
}

/// Extract semantic tokens from a tree-sitter parse tree.
/// Returns the delta-encoded `data` array as required by LSP.
pub fn extract_semantic_tokens(tree: &Tree, source: &str, language_id: &str) -> Vec<u32> {
    let mut raw_tokens = Vec::new();
    let root = tree.root_node();
    collect_tokens(&root, source, language_id, &mut raw_tokens);

    // Sort by line then column
    raw_tokens.sort_by(|a, b| a.line.cmp(&b.line).then(a.start_char.cmp(&b.start_char)));

    // Delta-encode
    let mut data = Vec::with_capacity(raw_tokens.len() * 5);
    let mut prev_line: u32 = 0;
    let mut prev_char: u32 = 0;
    for tok in &raw_tokens {
        let delta_line = tok.line - prev_line;
        let delta_char = if delta_line == 0 {
            tok.start_char - prev_char
        } else {
            tok.start_char
        };
        data.push(delta_line);
        data.push(delta_char);
        data.push(tok.length);
        data.push(tok.token_type);
        data.push(tok.token_modifiers);
        prev_line = tok.line;
        prev_char = tok.start_char;
    }

    data
}

fn collect_tokens(node: &Node, source: &str, language_id: &str, tokens: &mut Vec<RawToken>) {
    // Map the current node to a token type
    if let Some((token_type, modifiers)) = classify_node(node, source, language_id) {
        let start = node.start_position();
        let end = node.end_position();
        // Only emit tokens for single-line spans (multi-line tokens are handled by splitting)
        if start.row == end.row {
            tokens.push(RawToken {
                line: start.row as u32,
                start_char: start.column as u32,
                length: (end.column - start.column) as u32,
                token_type,
                token_modifiers: modifiers,
            });
            // Don't recurse into classified leaf nodes
            if node.child_count() == 0 {
                return;
            }
        }
    }

    // Recurse into children
    let mut cursor = node.walk();
    if cursor.goto_first_child() {
        loop {
            collect_tokens(&cursor.node(), source, language_id, tokens);
            if !cursor.goto_next_sibling() {
                break;
            }
        }
    }
}

/// Classify a tree-sitter node into an LSP semantic token type.
/// Returns `(tokenType, tokenModifiers)` or None if the node should not be highlighted.
fn classify_node(node: &Node, source: &str, _language_id: &str) -> Option<(u32, u32)> {
    let kind = node.kind();

    match kind {
        // ── Comments ──
        "comment" | "line_comment" | "block_comment" | "documentation_comment" | "doc_comment" => {
            Some((token_types::COMMENT, 0))
        }

        // ── Strings ──
        "string" | "string_literal" | "raw_string_literal" | "interpreted_string_literal"
        | "template_string" | "template_literal_type" | "string_content"
        | "string_fragment" | "heredoc_body" | "char_literal" => {
            Some((token_types::STRING, 0))
        }

        // ── Numbers ──
        "number" | "integer" | "float" | "integer_literal" | "float_literal"
        | "decimal_integer_literal" | "hex_integer_literal" | "octal_integer_literal"
        | "binary_integer_literal" | "decimal_floating_point_literal" | "int_literal"
        | "imaginary_literal" => {
            Some((token_types::NUMBER, 0))
        }

        // ── Regular expressions ──
        "regex" | "regex_pattern" => Some((token_types::REGEXP, 0)),

        // ── Keywords (tree-sitter leaves for keywords) ──
        "true" | "false" | "null" | "none" | "nil" | "undefined" | "None" | "True" | "False"
        | "self" | "this" | "super" | "return" | "break" | "continue" | "yield"
        | "await" | "async" | "throw" | "try" | "catch" | "finally"
        | "if" | "else" | "elif" | "for" | "while" | "do" | "switch" | "case" | "default"
        | "match" | "in" | "of" | "new" | "delete" | "typeof" | "instanceof" | "void"
        | "let" | "var" | "const" | "mut" | "pub" | "fn" | "def" | "func"
        | "class" | "struct" | "enum" | "interface" | "trait" | "impl" | "type"
        | "import" | "from" | "export" | "package" | "module" | "use" | "mod"
        | "extends" | "implements" | "with" | "as" | "is"
        | "static" | "final" | "abstract" | "override" | "virtual" | "private" | "protected" | "public"
        | "not" | "and" | "or" | "lambda" | "pass" | "raise" | "except" | "assert"
        | "go" | "chan" | "select" | "defer" | "range" | "map" | "make"
        | "unsafe" | "where" | "crate" | "extern" | "ref" | "move" | "loop"
        | "synchronized" | "throws" | "native" | "volatile" | "transient" => {
            Some((token_types::KEYWORD, 0))
        }

        // ── Function / method declarations ──
        "function_declaration" | "arrow_function" | "generator_function_declaration"
        | "function_definition" | "method_definition" | "function_item" | "method_declaration" => {
            // The name child is what we want to highlight, not the whole declaration
            if let Some(name) = node.child_by_field_name("name") {
                let start = name.start_position();
                let end = name.end_position();
                if start.row == end.row {
                    return Some((token_types::FUNCTION, token_modifiers::DECLARATION | token_modifiers::DEFINITION));
                }
            }
            None
        }

        // ── Class declarations ──
        "class_declaration" | "class_definition" | "struct_item" => {
            if let Some(name) = node.child_by_field_name("name") {
                let _start = name.start_position();
                return Some((token_types::CLASS, token_modifiers::DECLARATION));
            }
            None
        }

        // ── Interface / trait ──
        "interface_declaration" | "trait_item" => {
            Some((token_types::INTERFACE, token_modifiers::DECLARATION))
        }

        // ── Enum ──
        "enum_declaration" | "enum_item" => {
            Some((token_types::ENUM, token_modifiers::DECLARATION))
        }

        "enum_variant" => Some((token_types::ENUM_MEMBER, 0)),

        // ── Type identifiers (used as type annotations) ──
        "type_identifier" | "generic_type" | "predefined_type" | "builtin_type"
        | "primitive_type" | "type_alias_declaration" | "type_spec" => {
            Some((token_types::TYPE, 0))
        }

        // ── Property / field access ──
        "property_identifier" | "shorthand_property_identifier" | "field_identifier"
        | "field_declaration" | "field_expression" => {
            Some((token_types::PROPERTY, 0))
        }

        // ── Decorators ──
        "decorator" | "attribute_item" | "attribute" | "annotation" | "marker_annotation" => {
            Some((token_types::DECORATOR, 0))
        }

        // ── Macros (Rust) ──
        "macro_invocation" | "macro_definition" | "macro_rules!" => {
            Some((token_types::MACRO, 0))
        }

        // ── Namespace ──
        "namespace_definition" | "module_declaration" | "package_declaration"
        | "package_clause" => {
            Some((token_types::NAMESPACE, token_modifiers::DECLARATION))
        }

        // ── Parameters ──
        "formal_parameters" => None, // container, skip
        "required_parameter" | "optional_parameter" | "rest_pattern"
        | "parameter" | "simple_parameter" | "pattern" => {
            // Only classify the name, not the whole parameter node
            if node.child_count() == 0 {
                Some((token_types::PARAMETER, 0))
            } else {
                None // recurse into children
            }
        }

        // ── Call expressions: highlight the function name ──
        "call_expression" => {
            if let Some(func) = node.child_by_field_name("function") {
                let fkind = func.kind();
                if fkind == "identifier" || fkind == "member_expression" {
                    // We'll let the recursion handle the identifier classification
                }
            }
            None
        }

        // ── Identifiers: context-dependent ──
        "identifier" | "variable_name" => {
            // Check parent to determine context
            if let Some(parent) = node.parent() {
                match parent.kind() {
                    // Function call
                    "call_expression" if parent.child_by_field_name("function").map(|n| n.id()) == Some(node.id()) => {
                        Some((token_types::FUNCTION, 0))
                    }
                    // Method call (the method name part of member_expression)
                    "member_expression" => {
                        if let Some(gp) = parent.parent() {
                            if gp.kind() == "call_expression" && gp.child_by_field_name("function").map(|n| n.id()) == Some(parent.id()) {
                                // This is the property being called as a method
                                if parent.child_by_field_name("property").map(|n| n.id()) == Some(node.id()) {
                                    return Some((token_types::METHOD, 0));
                                }
                            }
                        }
                        Some((token_types::VARIABLE, 0))
                    }
                    // Function/method name in declaration
                    "function_declaration" | "function_definition" | "method_definition"
                    | "method_declaration" | "function_item"
                    | "arrow_function" | "generator_function_declaration" => {
                        if parent.child_by_field_name("name").map(|n| n.id()) == Some(node.id()) {
                            Some((token_types::FUNCTION, token_modifiers::DECLARATION))
                        } else {
                            Some((token_types::VARIABLE, 0))
                        }
                    }
                    // Class name
                    "class_declaration" | "class_definition" | "struct_item" => {
                        if parent.child_by_field_name("name").map(|n| n.id()) == Some(node.id()) {
                            Some((token_types::CLASS, token_modifiers::DECLARATION))
                        } else {
                            Some((token_types::VARIABLE, 0))
                        }
                    }
                    // Enum name
                    "enum_declaration" | "enum_item" => {
                        if parent.child_by_field_name("name").map(|n| n.id()) == Some(node.id()) {
                            Some((token_types::ENUM, token_modifiers::DECLARATION))
                        } else {
                            Some((token_types::VARIABLE, 0))
                        }
                    }
                    // Interface/trait name
                    "interface_declaration" | "trait_item" => {
                        if parent.child_by_field_name("name").map(|n| n.id()) == Some(node.id()) {
                            Some((token_types::INTERFACE, token_modifiers::DECLARATION))
                        } else {
                            Some((token_types::VARIABLE, 0))
                        }
                    }
                    // Type annotation context
                    "type_annotation" | "return_type" | "constraint" | "generic_type"
                    | "type_arguments" => {
                        Some((token_types::TYPE, 0))
                    }
                    // Parameter
                    "required_parameter" | "optional_parameter" | "formal_parameter"
                    | "simple_parameter" | "parameter" | "parameter_declaration" => {
                        if parent.child_by_field_name("pattern").map(|n| n.id()) == Some(node.id())
                            || parent.child_by_field_name("name").map(|n| n.id()) == Some(node.id())
                        {
                            Some((token_types::PARAMETER, token_modifiers::DECLARATION))
                        } else {
                            Some((token_types::VARIABLE, 0))
                        }
                    }
                    // Import
                    "import_specifier" | "import_clause" | "named_imports" => {
                        Some((token_types::VARIABLE, 0))
                    }
                    _ => {
                        // Check if it looks like a constant (ALL_CAPS)
                        let text = get_text(node, source);
                        if text.len() > 1 && text.chars().all(|c| c.is_uppercase() || c == '_') {
                            Some((token_types::VARIABLE, token_modifiers::READONLY))
                        } else {
                            Some((token_types::VARIABLE, 0))
                        }
                    }
                }
            } else {
                Some((token_types::VARIABLE, 0))
            }
        }

        _ => None, // Not classified — recurse into children
    }
}

fn get_text<'a>(node: &Node, source: &'a str) -> &'a str {
    let start = node.start_byte();
    let end = node.end_byte();
    if end <= source.len() {
        &source[start..end]
    } else {
        ""
    }
}
