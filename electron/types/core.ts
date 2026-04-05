/** 文件节点接口 */
export interface FileNode {
  path: string
  name: string
  type: 'file' | 'directory'
  children?: FileNode[]
  size?: number
  modifiedAt?: number
}

/** 文件信息接口 */
export interface FileStat {
  isFile: boolean
  isDirectory: boolean
  size: number
  modifiedAt: number
}

/** 文件变更事件 */
export interface FileChangeEvent {
  type: 'change' | 'rename'
  path: string
}

/** 终端创建选项 */
export interface TerminalCreateOptions {
  cols?: number
  rows?: number
  cwd?: string
  env?: Record<string, string>
  shell?: string
}

/** 终端数据事件 */
export interface TerminalDataEvent {
  id: string
  data: string
}

/** 终端退出事件 */
export interface TerminalExitEvent {
  id: string
  exitCode: number
  signal?: number
}
