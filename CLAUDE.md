# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Logos is a desktop code editor built with Electron 41 + Vue 3 (v2026.6.2), featuring Monaco Editor, an integrated terminal (xterm.js + node-pty), MDUI Material Design components, and a Rust-based language analysis daemon. It supports VS Code extension hosting, WASM extensions, remote SSH editing, DAP debugging, and ACP (Agent Client Protocol) integration.

## Commands

```bash
# Setup
./setup.sh                    # Full setup (install, build daemon, typecheck)
npm install                   # Install deps (runs electron-rebuild + patch-package)

# Development
npm run dev                   # Vite dev server
npm run electron:dev          # Electron dev mode (vite --mode electron)

# Build
npm run build                 # Full: typecheck + vite build + electron-builder
npm run build:daemon          # Rust daemon only (cd logos-lang && cargo build --release --package logos-daemon)
./build.sh [all|daemon|frontend]

# Quality
npm run typecheck             # vue-tsc --noEmit
npm run lint                  # ESLint with auto-fix (flat config: eslint.config.mts)

# Testing (Vitest, happy-dom environment)
npm run test                  # Run all tests
npm run test:watch            # Watch mode
npm run test:coverage         # With v8 coverage
npm run test:ui               # Vitest UI
npx vitest run tests/unit/stores/    # Run a specific test directory
npx vitest run tests/unit/services/fileService.test.ts  # Run a single test file
```

## Architecture

### Multi-Process Model

1. **Main Process** (`electron/main.ts`) — Window management, IPC handler registration, service coordination, protocol registration (`logos-extension://`)
2. **Preload** (`electron/preload.ts`) — Context bridge exposing `window.electronAPI` to renderer
3. **Renderer** (`src/`) — Vue 3 + Pinia app with Monaco Editor, vue-router (hash history), vue-i18n (zh-CN/en-US)
4. **Rust Daemon** (`logos-lang/`) — Language analysis via LSP protocol (Smart Mode)
5. **Extension Host** (`electron/extension-host.ts`, `electron/extension-host/`) — Separate process running VS Code extensions with VS Code API stub

### Directory Structure

```
electron/                     # Main process
  main.ts                     # Entry point — registers all IPC handlers
  preload.ts                  # Context bridge (window.electronAPI)
  extension-host.ts           # Extension host process entry
  extension-host/             # VS Code extension host internals
    loader.ts                 # Extension lifecycle loader
    rpc-protocol.ts           # Host↔renderer RPC
    vscode-api-stub.ts        # VS Code API compatibility shim
    vscode.ts                 # vscode module emulation
  ipc/                        # Domain-specific IPC handlers (13 files)
  services/                   # Backend services (see below)
  types/                      # Electron-side type definitions

src/                          # Renderer process (Vue 3)
  components/                 # UI components by feature area
    Agent/                    # ACP agent panel
    Analysis/                 # Todo panel, commit analysis
    BottomPanel/              # Terminal, problems, output
    Debug/                    # Debug sidebar, toolbar
    Extensions/               # Extension marketplace & panels
    FileExplorer/             # File tree
    Git/                      # Git panel, staging
    GitGraph/                 # Commit graph visualization
    GitLens/                  # File history, blame
    Intelligence/             # Smart/Basic mode UI
    Merge/                    # Merge conflict resolution
    Rebase/                   # Interactive rebase
    Refactor/                 # Refactoring UI
    Reflog/                   # Git reflog viewer
    Remote/                   # SSH remote explorer
    Search/                   # Project-wide search
    StatusBar/                # Status bar indicators
    Update/                   # Auto-update notification
    common/                   # Shared UI components
  composables/                # Vue composables (useAppLifecycle, useAppShortcuts, useBreakpoints)
  services/                   # Frontend services
    debug/                    # Debug hover, inline values, breakpoint widgets
    extensions/               # Extension providers
    inspection/               # Code inspection engine + rules
    integrations/             # Third-party integrations (Slack)
    language/                 # DaemonLanguageService, WASM languages
    lsp/                      # CapabilityRouter, DiagnosticsManager, IntelligenceManager, providers
    monaco/                   # Monaco language config
  stores/                     # Pinia stores (33 files)
  types/                      # TypeScript type definitions (21 files)
  views/                      # Route views (9 views)
  router/                     # Vue Router (hash history)
  i18n/                       # Internationalization (zh-CN, en-US)
  config/                     # App command definitions
  utils/                      # Utility functions

shared/                       # Types shared between main & renderer
  debug/                      # Inlined DAP types, shared debug interfaces

logos-lang/                   # Rust workspace (7 crates)
tests/unit/                   # Vitest tests (~31 test files)
  components/                 # Component tests
  extension-host/             # Extension host tests
  services/                   # Service tests (including debug/)
  stores/                     # Store tests
scripts/                      # Build & maintenance scripts
docs/                         # Design docs, architecture plans, feature specs
packaging/                    # Platform-specific packaging (aur/, homebrew/, windows/)
patches/                      # npm patch-package patches
```

### IPC Communication

All renderer-to-main communication goes through `window.electronAPI`:
- `window.electronAPI.fileSystem.*`, `window.electronAPI.git.*`, `window.electronAPI.terminal.*`, etc.

Each backend service registers its own IPC handlers in `electron/main.ts` via `register*Handlers()` functions. The preload script defines the typed bridge interface.

Domain-specific IPC handlers live in `electron/ipc/` (13 files): `core`, `daemon`, `debug`, `extensions`, `fileSystem`, `git`, `github`, `gitlab`, `intelligence`, `memory`, `pkg`, `remote`, `terminal`.

### Backend Services (`electron/services/`)

| Service | Purpose |
|---------|---------|
| `fileService` | File operations, directory watching |
| `git/` | Git CLI wrappers (cliOps, nativeOps, repoManager, mappers) |
| `terminalService` | PTY management (node-pty) |
| `intelligenceService` | Diagnostic routing across TypeScript API / LSP / Rust daemon |
| `extensionService` | VS Code extension host lifecycle |
| `wasmExtensionService` | WASM extension sandboxed runtime |
| `languageDaemonHandlers` | IPC bridge to Rust daemon |
| `languageDaemonService` | Rust daemon process lifecycle |
| `lspDetection` | Scans project manifests, detects installed LSP servers |
| `debug/` | DAP debugging (DAPClient, adapters, breakpoints, sessions, transports) |
| `remote/` | SSH remote editing (sshConnection, remoteFileService, remoteFileWatcher) |
| `acpService` | Agent Client Protocol client management |
| `commitAnalysisService` | Commit analysis features |
| `githubService` | GitHub API integration |
| `gitlabService` | GitLab API integration |
| `updateService` | Auto-update via electron-updater |
| `memoryMonitorService` | Memory usage monitoring |
| `packageManagerService` | Package manager detection and operations |
| `projectSettingsService` | Per-project settings (`.logos/settings.json`) |

### Frontend State (`src/stores/`)

33 Pinia stores organized by feature:

- **Core**: `editor` (tabs, cursor, dirty state), `fileExplorer` (directory tree), `settings` (user preferences), `theme` (theming), `bottomPanel` (panel state), `notification` (toast messages)
- **Git**: `git` (branches, staging, status), `gitGraph` (commit graph), `diff` (diff viewer), `merge` (merge conflicts), `rebase` (interactive rebase), `reflog` (reflog viewer), `blame` (git blame), `fileHistory` (file history), `mergereqstreview` (MR review)
- **Intelligence**: `intelligence` (Smart/Basic/Auto mode), `callHierarchy`, `impactAnalysis`, `inspection` (code inspection), `problems` (diagnostics)
- **Extensions**: `extensions` (marketplace), `extensionPanels`, `extensionStatusBar`, `extensionUi`
- **Debug**: `debug` (debug state), `debug/` (sub-store with types)
- **Other**: `terminal`, `remote` (SSH), `agent` (ACP), `commitAnalysis`, `devops`, `todos`, `update`

### Frontend Views & Router

9 route views using hash-based routing (`createWebHashHistory`):

| Route | View | Purpose |
|-------|------|---------|
| `/` | `EditorView` | Main code editor (default) |
| `/terminal` | `TerminalView` | Standalone terminal |
| `/devops` | `DevOpsView` | DevOps dashboard |
| `/settings` | `SettingsView` | User preferences |
| `/diff` | `DiffEditorView` | Side-by-side diff |
| `/merge` | `MergeConflictView` | 3-way merge |
| `/rebase` | `InteractiveRebaseView` | Interactive rebase |
| `/reflog` | `ReflogView` | Git reflog |
| `/extension-panel` | `ExtensionPanelView` | Extension webview |

### Rust Daemon Workspace (`logos-lang/`)

Cargo workspace with 7 crates:

| Crate | Purpose |
|-------|---------|
| `logos-core` | Core data structures and processing |
| `logos-daemon` | LSP server binary (the daemon process) |
| `logos-parser` | Tree-sitter parsers (Python, Go, Rust, C/C++, Java, JS/TS) |
| `logos-semantic` | Type checking and semantic analysis |
| `logos-index` | Symbol indexing |
| `logos-refactor` | Refactoring operations |
| `logos-psi` | Program Structure Interface — semantic tree layer on top of AST |

Tree-sitter v0.24 with language grammars v0.23. Release profile uses LTO + single codegen unit + `panic = "abort"`.

### Intelligence Modes

- **Basic Mode** — Standard LSP servers; fast startup, low memory
- **Smart Mode** — Full indexing via Rust daemon; adds call hierarchy, impact analysis, safe refactoring
- **Auto Mode** — Selects based on project size/complexity (>5000 files → Basic)

The `lspDetection` service scans project files to detect language ecosystems and checks for installed LSP binaries. The `intelligenceService` routes diagnostics across TypeScript's language service API, external LSP servers, and the Rust daemon.

### Extension System

- VS Code extension host runs in a separate process (`electron/extension-host.ts`)
- Host provides VS Code API compatibility via `vscode-api-stub.ts` and `vscode.ts`
- WASM extensions run in a sandboxed runtime with permission enforcement
- Extension manifests follow VS Code conventions
- Custom `logos-extension://` protocol serves extension assets securely (path-restricted to `userData/extensions/`)
- WASM LSP server (`logos-languageserver`) bundled from npm, with C stdlib env shim for tree-sitter WASM binaries

### Debug System

Full DAP (Debug Adapter Protocol) implementation in `electron/services/debug/`:
- `debugService.ts` — Session lifecycle coordinator
- `DAPClient.ts` — DAP protocol client
- `adapters/` — Adapter management with auto-download for js-debug and debugpy
- `transports/` — DAP transport layer
- `breakpointManager.ts`, `dataBreakpointManager.ts`, `watchExpressionManager.ts` — Debug state
- `configurationManager.ts` — Launch/attach configurations
- Shared types live in `shared/debug/types.ts` (inlined DAP types, no runtime dependency on `@vscode/debugprotocol`)

### Remote SSH Editing

`electron/services/remote/` provides SSH-based remote development:
- `sshConnection.ts` — SSH2 connection management
- `remoteFileService.ts` — Remote file operations
- `remoteFileWatcher.ts` — Remote file change detection

## Code Conventions

- TypeScript throughout, strict mode enabled (`noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`)
- Target: ES2022, module: ESNext, bundler module resolution
- Path aliases: `@/` → `src/`, `@shared/` → `shared/`
- Use MDUI web components (`<mdui-*>`) for UI elements, not custom div implementations
- Use MDUI CSS variables (`--mdui-color-*`) for colors, not hardcoded values
- Vue SFCs use `<script setup lang="ts">` composition API
- Conventional Commits: `<type>(<scope>): <description>` (feat, fix, docs, style, refactor, perf, test, chore)
- Code comments are a mix of Chinese and English; service headers often use Chinese doc comments
- ESLint flat config (`eslint.config.mts`) covers TS, Vue, JSON, Markdown, and CSS
- Sentry error tracking integrated (enabled in CI only)
- Per-project settings stored in `.logos/settings.json`

### Testing

- Framework: Vitest with happy-dom environment
- Config: `vitest.config.ts` (separate from vite.config.ts)
- Setup: `tests/setup.ts` — mocks `window.electronAPI` globally
- Tests in `tests/unit/` mirror source structure: `components/`, `services/`, `stores/`, `extension-host/`
- Monaco Editor is mocked via alias in vitest resolve config (`tests/__mocks__/monaco-editor.ts`)
- Coverage: v8 provider, reporters: text, json, html, lcov
- Test timeout: 10s, hook timeout: 10s

## CI Requirements

CI is defined in `.github/workflows/Check.yml`:

- **Typecheck & Test** (Node 24) — `npm run typecheck` + `npm run test:coverage` + extension host tests
- **Rust Check** — `cargo check --all-targets` in `logos-lang/`
- **Build & Package** — Runs on push to `main` only (not PRs), builds on ubuntu/macOS/Windows

Release workflow (`.github/workflows/Release.yml`) triggers on version tags (`v*`) and builds cross-platform installers (DMG, NSIS, AppImage, deb, rpm).

PRs to `main` require:
- Both CI jobs passing
- At least 1 approval
- Branch must be up-to-date with main
