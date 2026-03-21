//! Static configuration for external LSP servers

/// Configuration for an external language server
pub struct ExternalServerConfig {
    pub language_id: &'static str,
    pub command: &'static str,
    pub args: &'static [&'static str],
}

static CONFIGS: &[ExternalServerConfig] = &[
    ExternalServerConfig {
        language_id: "python",
        command: "pyright-langserver",
        args: &["--stdio"],
    },
    ExternalServerConfig {
        language_id: "go",
        command: "gopls",
        args: &["serve"],
    },
    ExternalServerConfig {
        language_id: "rust",
        command: "rust-analyzer",
        args: &[],
    },
    ExternalServerConfig {
        language_id: "c",
        command: "clangd",
        args: &["--background-index"],
    },
    ExternalServerConfig {
        language_id: "cpp",
        command: "clangd",
        args: &["--background-index"],
    },
    ExternalServerConfig {
        language_id: "java",
        command: "jdtls",
        args: &[],
    },
    // TypeScript/JavaScript — used for TSX/JSX semantic analysis
    ExternalServerConfig {
        language_id: "typescript",
        command: "typescript-language-server",
        args: &["--stdio"],
    },
    ExternalServerConfig {
        language_id: "typescriptreact",
        command: "typescript-language-server",
        args: &["--stdio"],
    },
    ExternalServerConfig {
        language_id: "javascriptreact",
        command: "typescript-language-server",
        args: &["--stdio"],
    },
    // Vue — prefer @vue/language-server (Volar 2.x), fallback to vue-language-server
    ExternalServerConfig {
        language_id: "vue",
        command: "vue-language-server",
        args: &["--stdio"],
    },
];

/// Alternative commands to try for Vue language server
pub static VUE_FALLBACK_COMMANDS: &[&str] = &[
    "vue-language-server",
    "volar-server",
];

/// Look up the server config for a given language ID
pub fn get_config(language_id: &str) -> Option<&'static ExternalServerConfig> {
    CONFIGS.iter().find(|c| c.language_id == language_id)
}
