// ============ Remote Development Types ============

/** SSH 认证方式 */
export type AuthMethod = 'password' | 'key' | 'agent'

/** 连接状态 */
export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'error'

/** SSH 连接配置 */
export interface SSHConnectionConfig {
  id?: string
  name: string
  host: string
  port: number
  username: string
  authMethod: AuthMethod
  password?: string
  privateKeyPath?: string
  passphrase?: string
  remoteWorkspacePath?: string
  keepAliveInterval?: number
}

/** 远程连接 */
export interface RemoteConnection {
  id: string
  config: SSHConnectionConfig
  state: ConnectionState
  error?: string
  connectedAt?: number
  fingerprint?: string
}

/** 远程文件节点 */
export interface RemoteFileNode {
  name: string
  path: string
  isDirectory: boolean
  children?: RemoteFileNode[]
}

/** 远程文件状态 */
export interface RemoteFileStat {
  name: string
  path: string
  isDirectory: boolean
  isFile: boolean
  isSymlink: boolean
  size: number
  mtime: number
  atime: number
  mode: number
}

/** 远程终端选项 */
export interface RemoteTerminalOptions {
  cwd?: string
  cols?: number
  rows?: number
  env?: Record<string, string>
}

/** 远程操作结果 */
export interface RemoteOperationResult<T = void> {
  success: boolean
  data?: T
  error?: string
}
