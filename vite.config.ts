import { sentryVitePlugin } from "@sentry/vite-plugin";
import { defineConfig, type PluginOption } from 'vite'
import vue from '@vitejs/plugin-vue'
import electron from 'vite-plugin-electron'
import renderer from 'vite-plugin-electron-renderer'
import monacoEditor from 'vite-plugin-monaco-editor'
import { viteStaticCopy } from 'vite-plugin-static-copy'
import { resolve, extname } from 'path'
import { readFileSync, writeFileSync, existsSync } from 'fs'

const isCI = Boolean(process.env.CI) || process.env.GITHUB_ACTIONS === 'true'
const sentryPlugin = isCI
  ? sentryVitePlugin({
      org: "zixiao-labs",
      project: "logos"
    })
  : null

const WASM_LSP_DIR = resolve(__dirname, 'node_modules/logos-languageserver/dist')

const MIME_TYPES: Record<string, string> = {
  '.js': 'application/javascript',
  '.wasm': 'application/wasm',
  '.map': 'application/json',
}

// wasm-bindgen generates `import * as importN from "env"` which browsers
// cannot resolve as a bare module specifier.  The WASM binary (tree-sitter)
// needs C stdlib functions (malloc, calloc, iswspace, …) from the "env"
// namespace.  We patch the glue code to provide JS implementations that
// operate on the WASM linear memory via wasm-bindgen's exported allocator.
const ENV_IMPORT_RE = /import \* as (import\d+) from "env"/g

// JS implementation of the 20 C stdlib functions required by the WASM binary.
// Uses closures over `wasm` (the module-scoped variable in the glue code)
// which is only accessed at call-time, well after WASM instantiation.
const ENV_SHIM_CODE = `
const __wasm_env_shim = (() => {
  const mem = () => new Uint8Array(wasm.memory.buffer);
  const dv = () => new DataView(wasm.memory.buffer);
  const _malloc = (n) => wasm.__wbindgen_export(n, 1) >>> 0;
  return {
    malloc: _malloc,
    calloc: (c, s) => { const t = c * s, p = _malloc(t); mem().fill(0, p, p + t); return p; },
    realloc: (p, s) => p ? (wasm.__wbindgen_export2(p, 0, s, 1) >>> 0) : _malloc(s),
    free: () => {},
    iswspace: (c) => /\\s/.test(String.fromCodePoint(c)) ? 1 : 0,
    iswalpha: (c) => /\\p{L}/u.test(String.fromCodePoint(c)) ? 1 : 0,
    iswalnum: (c) => /[\\p{L}\\p{N}]/u.test(String.fromCodePoint(c)) ? 1 : 0,
    iswdigit: (c) => c >= 48 && c <= 57 ? 1 : 0,
    towupper: (c) => String.fromCodePoint(c).toUpperCase().codePointAt(0) || c,
    strncpy: (d, s, n) => { const b = mem(); let i = 0; for (; i < n && b[s + i]; i++) b[d + i] = b[s + i]; for (; i < n; i++) b[d + i] = 0; return d; },
    strncmp: (a, b, n) => { const x = mem(); for (let i = 0; i < n; i++) { const c = x[a + i], d = x[b + i]; if (c !== d) return c < d ? -1 : 1; if (!c) return 0; } return 0; },
    fprintf: () => 0, snprintf: () => 0, vsnprintf: () => 0,
    fclose: () => 0, fputs: () => 0, fwrite: () => 0, fputc: () => 0,
    abort: () => { throw new Error("WASM abort"); },
    clock_gettime: (_, t) => { const ms = performance.now(), v = dv(); v.setInt32(t, ms / 1000 | 0, true); v.setInt32(t + 4, (ms % 1000) * 1e6 | 0, true); return 0; },
  };
})();`.trim()

// The WASM LSP server reads stdin with a BYOB reader (`{ mode: 'byob' }`),
// but TransformStream only creates a default ReadableStream.  Replace it
// with a byte-capable ReadableStream so BYOB getReader() succeeds.
function patchWorker(src: string): string {
  return src
    .replace(
      /const inputStream = new TransformStream\(\);\s*outputWriter = inputStream\.writable\.getWriter\(\);/,
      'const inputReadable = new ReadableStream({ type: "bytes", start(c) { outputWriter = c; } });'
    )
    .replace('inputStream.readable', 'inputReadable')
    .replace('await outputWriter.write(frame);', 'outputWriter.enqueue(frame);')
}

function patchWasmGlue(src: string): string {
  if (!ENV_IMPORT_RE.test(src)) return src
  ENV_IMPORT_RE.lastIndex = 0 // reset after .test()
  let first = true
  return src.replace(ENV_IMPORT_RE, (_, name: string) => {
    if (first) {
      first = false
      return ENV_SHIM_CODE + '\nconst ' + name + ' = __wasm_env_shim'
    }
    return 'const ' + name + ' = __wasm_env_shim'
  })
}

export default defineConfig({
  plugins: [({
    name: 'serve-wasm-lsp',
    configureServer(server) {
      server.middlewares.use('/wasm-lsp', (req, res, next) => {
        const fileName = (req.url ?? '/').slice(1) // strip leading '/'
        if (!fileName) return next()
        const filePath = resolve(WASM_LSP_DIR, fileName)
        if (!filePath.startsWith(WASM_LSP_DIR) || !existsSync(filePath)) return next()
        const mime = MIME_TYPES[extname(filePath)] ?? 'application/octet-stream'
        res.setHeader('Content-Type', mime)
        let content: string | Buffer = readFileSync(filePath)
        if (fileName === 'logos_ls_wasm.js') {
          content = patchWasmGlue(content.toString())
        } else if (fileName === 'worker.js') {
          content = patchWorker(content.toString())
        }
        res.end(content)
      })
    },
    closeBundle() {
      const wasmDir = resolve(__dirname, 'dist/wasm-lsp')
      const glueFile = resolve(wasmDir, 'logos_ls_wasm.js')
      if (existsSync(glueFile)) {
        const src = readFileSync(glueFile, 'utf-8')
        const patched = patchWasmGlue(src)
        if (patched !== src) writeFileSync(glueFile, patched)
      }
      const workerFile = resolve(wasmDir, 'worker.js')
      if (existsSync(workerFile)) {
        const src = readFileSync(workerFile, 'utf-8')
        const patched = patchWorker(src)
        if (patched !== src) writeFileSync(workerFile, patched)
      }
    },
  }) satisfies PluginOption, viteStaticCopy({
    targets: [
      {
        src: 'node_modules/logos-languageserver/dist/worker.js',
        dest: 'wasm-lsp'
      },
      {
        src: 'node_modules/logos-languageserver/dist/logos_ls_wasm.js',
        dest: 'wasm-lsp'
      },
      {
        src: 'node_modules/logos-languageserver/dist/logos_ls_wasm_bg.wasm',
        dest: 'wasm-lsp'
      }
    ]
  }), vue({
    template: {
      compilerOptions: {
        // 将 mdui- 开头的标签视为自定义元素
        isCustomElement: (tag) => tag.startsWith('mdui-')
      }
    }
  }), monacoEditor({
    languageWorkers: ['editorWorkerService', 'css', 'html', 'json', 'typescript']
  }), electron([
    {
      entry: 'electron/main.ts',
      vite: {
        resolve: {
          alias: {
            '@shared': resolve(__dirname, 'shared')
          }
        },
        build: {
            sourcemap: true,
          outDir: 'dist-electron',
          rollupOptions: {
            external: ['electron', 'node-pty', 'ssh2', '@sentry/electron/main', 'thunderbringer', 'typescript']
          }
        }
      }
    },
    {
      entry: 'electron/extension-host.ts',
      vite: {
        resolve: {
          alias: {
            '@shared': resolve(__dirname, 'shared')
          }
        },
        build: {
          sourcemap: true,
          outDir: 'dist-electron'
        }
      }
    },
    {
      entry: 'electron/preload.ts',
      onstart: (options) => {
        options.reload()
      },
      vite: {
        resolve: {
          alias: {
            '@shared': resolve(__dirname, 'shared')
          }
        },
        build: {
            sourcemap: true,
          outDir: 'dist-electron'
        }
      }
    }
  ]), renderer(), sentryPlugin].filter(Boolean) as PluginOption[],
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
      '@shared': resolve(__dirname, 'shared'),
      '@sentry/electron/renderer': resolve(__dirname, 'node_modules/@sentry/electron/renderer/index.js')
    }
  },
  build: {
      sourcemap: true,
    outDir: 'dist',
    emptyOutDir: true
  },
  server: {
    port: 5173,
    strictPort: true
  }
})
