/**
 * LSP 检测服务
 * 扫描项目 manifest 文件判断项目类型，检查系统 PATH 中是否安装了对应的 LSP 二进制文件
 */

import * as path from 'path'
import * as fs from 'fs'
import * as os from 'os'

/** 单个语言的检测结果 */
export interface DetectedLanguageServer {
  languageId: string
  serverName: string
  isInstalled: boolean
  binaryPath: string | null
}

/** 混合模式检测结果 */
export interface HybridDetectionResult {
  detectedLanguages: DetectedLanguageServer[]
}

/** Manifest 到语言的映射 */
interface ManifestMapping {
  /** 要检查的文件名（相对于项目根目录） */
  files: string[]
  languageId: string
  serverName: string
  command: string
}

const MANIFEST_MAPPINGS: ManifestMapping[] = [
  {
    files: ['Cargo.toml'],
    languageId: 'rust',
    serverName: 'rust-analyzer',
    command: 'rust-analyzer',
  },
  {
    files: ['pyproject.toml', 'setup.py', 'requirements.txt'],
    languageId: 'python',
    serverName: 'pyright',
    command: 'pyright-langserver',
  },
  {
    files: ['go.mod'],
    languageId: 'go',
    serverName: 'gopls',
    command: 'gopls',
  },
  {
    files: ['CMakeLists.txt'],
    languageId: 'c',
    serverName: 'clangd',
    command: 'clangd',
  },
  {
    files: ['pom.xml', 'build.gradle', 'build.gradle.kts'],
    languageId: 'java',
    serverName: 'jdtls',
    command: 'jdtls',
  },
  {
    files: ['package.json'],
    languageId: 'vue',
    serverName: 'vue-language-server (Volar)',
    command: 'vue-language-server',
  },
]

/** Alternative commands to check for Vue/Volar language server */
const VUE_FALLBACK_COMMANDS = ['vue-language-server', 'volar-server']

/**
 * 在 PATH 中查找命令
 */
export function findCommandInPath(command: string): string | null {
  if (path.isAbsolute(command) && fs.existsSync(command)) {
    return command
  }

  const pathDirs = (process.env.PATH || '').split(path.delimiter)
  for (const dir of pathDirs) {
    const fullPath = path.join(dir, command)
    if (fs.existsSync(fullPath)) {
      return fullPath
    }
    if (os.platform() === 'win32') {
      for (const ext of ['.exe', '.cmd', '.bat']) {
        const extPath = fullPath + ext
        if (fs.existsSync(extPath)) {
          return extPath
        }
      }
    }
  }

  return null
}

/**
 * 检测项目中使用的语言及其对应 LSP 的安装情况
 */
export function detectProjectLanguages(projectRoot: string): HybridDetectionResult {
  const detectedLanguages: DetectedLanguageServer[] = []
  const seen = new Set<string>()

  for (const mapping of MANIFEST_MAPPINGS) {
    if (seen.has(mapping.languageId)) continue

    const hasManifest = mapping.files.some(file =>
      fs.existsSync(path.join(projectRoot, file))
    )
    if (!hasManifest) continue

    // Vue: only detect if project actually has .vue files (not just any npm project)
    if (mapping.languageId === 'vue') {
      if (!hasVueFiles(projectRoot)) continue
    }

    seen.add(mapping.languageId)

    // Try primary command, then fallbacks for Vue
    let binaryPath = findCommandInPath(mapping.command)
    if (!binaryPath && mapping.languageId === 'vue') {
      for (const fallback of VUE_FALLBACK_COMMANDS) {
        binaryPath = findCommandInPath(fallback)
        if (binaryPath) break
      }
    }

    detectedLanguages.push({
      languageId: mapping.languageId,
      serverName: mapping.serverName,
      isInstalled: binaryPath !== null,
      binaryPath,
    })
  }

  return { detectedLanguages }
}

/**
 * 检查所有预配置 LSP 的安装情况（不依赖项目 manifest）
 */
export function detectInstalledServers(): DetectedLanguageServer[] {
  return MANIFEST_MAPPINGS.map(mapping => {
    const binaryPath = findCommandInPath(mapping.command)
    return {
      languageId: mapping.languageId,
      serverName: mapping.serverName,
      isInstalled: binaryPath !== null,
      binaryPath,
    }
  })
}

/**
 * Check if the project root (src/ or root) contains any .vue files (shallow scan)
 */
function hasVueFiles(projectRoot: string): boolean {
  const dirsToCheck = [projectRoot, path.join(projectRoot, 'src')]
  for (const dir of dirsToCheck) {
    try {
      const entries = fs.readdirSync(dir)
      if (entries.some(e => e.endsWith('.vue'))) return true
    } catch {
      // Directory doesn't exist or isn't readable
    }
  }
  return false
}

/**
 * Check if Volar (Vue language server) is installed and available
 */
export function isVolarInstalled(): boolean {
  return (
    findCommandInPath('vue-language-server') !== null ||
    VUE_FALLBACK_COMMANDS.some(cmd => findCommandInPath(cmd) !== null)
  )
}
