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
]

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

    seen.add(mapping.languageId)
    const binaryPath = findCommandInPath(mapping.command)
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
