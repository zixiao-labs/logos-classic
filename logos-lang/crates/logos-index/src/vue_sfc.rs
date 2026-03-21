//! Vue Single-File Component (SFC) Parser
//!
//! Extracts `<template>`, `<script>`, `<script setup>`, and `<style>` blocks
//! from Vue SFC files with their line offsets, enabling proper offset mapping
//! when analyzing script content with the TypeScript adapter.

use logos_core::Range;

/// A parsed block from a Vue SFC
#[derive(Debug, Clone)]
pub struct SfcBlock {
    /// Block type: "template", "script", "style"
    pub block_type: String,
    /// Attributes on the tag (e.g., lang="ts", setup, scoped)
    pub attrs: Vec<(String, Option<String>)>,
    /// Content of the block (between open and close tags)
    pub content: String,
    /// Line offset of the content start (0-based) within the full SFC
    pub start_line: usize,
    /// Line offset of the content end (0-based) within the full SFC
    pub end_line: usize,
}

impl SfcBlock {
    /// Check if this block has a specific attribute
    pub fn has_attr(&self, name: &str) -> bool {
        self.attrs.iter().any(|(k, _)| k == name)
    }

    /// Get attribute value
    pub fn get_attr(&self, name: &str) -> Option<&str> {
        self.attrs
            .iter()
            .find(|(k, _)| k == name)
            .and_then(|(_, v)| v.as_deref())
    }

    /// Check if this is a `<script setup>` block
    pub fn is_setup(&self) -> bool {
        self.block_type == "script" && self.has_attr("setup")
    }

    /// Get the lang attribute (defaults based on block type)
    pub fn lang(&self) -> &str {
        self.get_attr("lang").unwrap_or(match self.block_type.as_str() {
            "script" => "js",
            "style" => "css",
            "template" => "html",
            _ => "",
        })
    }
}

/// Parsed Vue SFC structure
#[derive(Debug, Default)]
pub struct ParsedSfc {
    pub template: Option<SfcBlock>,
    pub scripts: Vec<SfcBlock>,
    pub styles: Vec<SfcBlock>,
    pub custom_blocks: Vec<SfcBlock>,
}

impl ParsedSfc {
    /// Get the primary script block (prefers `<script setup>` over `<script>`)
    pub fn main_script(&self) -> Option<&SfcBlock> {
        self.scripts
            .iter()
            .find(|s| s.is_setup())
            .or_else(|| self.scripts.first())
    }

    /// Check if any script uses TypeScript
    pub fn is_typescript(&self) -> bool {
        self.scripts
            .iter()
            .any(|s| matches!(s.lang(), "ts" | "tsx" | "typescript"))
    }
}

/// Parse a Vue SFC source into its component blocks
pub fn parse_sfc(source: &str) -> ParsedSfc {
    let mut sfc = ParsedSfc::default();
    let lines: Vec<&str> = source.lines().collect();

    let mut i = 0;
    while i < lines.len() {
        let line = lines[i].trim();

        // Look for opening tags: <template>, <script>, <style>, or custom blocks
        if let Some(tag_info) = parse_opening_tag(line) {
            let block_type = tag_info.0.clone();
            let attrs = tag_info.1.clone();

            // Find the closing tag
            let close_tag = format!("</{}>", block_type);
            let content_start = i + 1;
            let mut content_end = content_start;

            let mut j = content_start;
            while j < lines.len() {
                if lines[j].trim().starts_with(&close_tag) {
                    content_end = j;
                    break;
                }
                j += 1;
            }

            if j >= lines.len() {
                // Unclosed tag — take everything until EOF
                content_end = lines.len();
            }

            let content = if content_start < content_end {
                lines[content_start..content_end].join("\n")
            } else {
                String::new()
            };

            let block = SfcBlock {
                block_type: block_type.clone(),
                attrs,
                content,
                start_line: content_start,
                end_line: content_end,
            };

            match block_type.as_str() {
                "template" => sfc.template = Some(block),
                "script" => sfc.scripts.push(block),
                "style" => sfc.styles.push(block),
                _ => sfc.custom_blocks.push(block),
            }

            i = j + 1;
        } else {
            i += 1;
        }
    }

    sfc
}

/// Parse an opening tag line like `<script setup lang="ts">` into (tag_name, attributes)
fn parse_opening_tag(line: &str) -> Option<(String, Vec<(String, Option<String>)>)> {
    let line = line.trim();
    if !line.starts_with('<') || line.starts_with("</") || line.starts_with("<!--") {
        return None;
    }

    // Extract tag content (between < and >)
    let end = line.find('>')?;
    let tag_content = &line[1..end];

    // Handle self-closing tags (we skip them for SFC blocks)
    if tag_content.ends_with('/') {
        return None;
    }

    let mut parts = tag_content.split_whitespace();
    let tag_name = parts.next()?.to_string();

    // Only accept known SFC top-level tags
    if !matches!(tag_name.as_str(), "template" | "script" | "style") {
        return None;
    }

    // Parse attributes
    let mut attrs = Vec::new();
    let attr_str = &tag_content[tag_name.len()..];
    parse_attrs(attr_str, &mut attrs);

    Some((tag_name, attrs))
}

/// Parse attributes from a string like ` setup lang="ts" scoped`
fn parse_attrs(input: &str, out: &mut Vec<(String, Option<String>)>) {
    let input = input.trim();
    if input.is_empty() {
        return;
    }

    let mut chars = input.chars().peekable();
    while chars.peek().is_some() {
        // Skip whitespace
        while chars.peek().is_some_and(|c| c.is_whitespace()) {
            chars.next();
        }

        // Read attribute name
        let mut name = String::new();
        while chars
            .peek()
            .is_some_and(|c| !c.is_whitespace() && *c != '=')
        {
            name.push(chars.next().unwrap());
        }

        if name.is_empty() {
            break;
        }

        // Check for value
        if chars.peek() == Some(&'=') {
            chars.next(); // consume '='

            let mut value = String::new();
            if chars.peek() == Some(&'"') || chars.peek() == Some(&'\'') {
                let quote = chars.next().unwrap();
                while chars.peek().is_some_and(|c| *c != quote) {
                    value.push(chars.next().unwrap());
                }
                chars.next(); // consume closing quote
            } else {
                while chars
                    .peek()
                    .is_some_and(|c| !c.is_whitespace())
                {
                    value.push(chars.next().unwrap());
                }
            }
            out.push((name, Some(value)));
        } else {
            // Boolean attribute (e.g., "setup", "scoped")
            out.push((name, None));
        }
    }
}

/// Adjust a Range from script-block-relative to SFC-absolute coordinates
pub fn offset_range(range: Range, line_offset: usize) -> Range {
    Range {
        start: logos_core::Position {
            line: range.start.line + line_offset as u32,
            column: range.start.column,
        },
        end: logos_core::Position {
            line: range.end.line + line_offset as u32,
            column: range.end.column,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_basic_sfc() {
        let source = r#"<template>
  <div>{{ msg }}</div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
const msg = ref('Hello')
</script>

<style scoped>
.container { color: red; }
</style>"#;

        let sfc = parse_sfc(source);

        assert!(sfc.template.is_some());
        let tpl = sfc.template.unwrap();
        assert_eq!(tpl.start_line, 1);
        assert!(tpl.content.contains("{{ msg }}"));

        assert_eq!(sfc.scripts.len(), 1);
        let script = &sfc.scripts[0];
        assert!(script.is_setup());
        assert_eq!(script.lang(), "ts");
        assert_eq!(script.start_line, 5);
        assert!(script.content.contains("import { ref }"));
        assert!(script.content.contains("const msg"));

        assert_eq!(sfc.styles.len(), 1);
        assert!(sfc.styles[0].has_attr("scoped"));
    }

    #[test]
    fn test_parse_dual_script() {
        let source = r#"<script lang="ts">
export default { name: 'MyComp' }
</script>

<script setup lang="ts">
const x = 1
</script>"#;

        let sfc = parse_sfc(source);
        assert_eq!(sfc.scripts.len(), 2);
        assert!(!sfc.scripts[0].is_setup());
        assert!(sfc.scripts[1].is_setup());
        assert!(sfc.is_typescript());

        // main_script prefers <script setup>
        assert!(sfc.main_script().unwrap().is_setup());
    }

    #[test]
    fn test_parse_attrs() {
        let mut attrs = Vec::new();
        parse_attrs(r#" setup lang="ts" scoped "#, &mut attrs);
        assert_eq!(attrs.len(), 3);
        assert_eq!(attrs[0], ("setup".to_string(), None));
        assert_eq!(attrs[1], ("lang".to_string(), Some("ts".to_string())));
        assert_eq!(attrs[2], ("scoped".to_string(), None));
    }

    #[test]
    fn test_offset_range() {
        let range = Range {
            start: logos_core::Position { line: 2, column: 5 },
            end: logos_core::Position { line: 2, column: 10 },
        };
        let adjusted = offset_range(range, 10);
        assert_eq!(adjusted.start.line, 12);
        assert_eq!(adjusted.end.line, 12);
        assert_eq!(adjusted.start.column, 5);
    }
}
