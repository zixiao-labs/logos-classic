/**
 * ACP (Agent Client Protocol) 服务
 * 管理 AcpClient 实例的生命周期，处理 IPC 通信
 */

import { ipcMain, BrowserWindow } from 'electron'
import * as fs from 'fs/promises'
import * as path from 'path'
import * as os from 'os'

// yu-acp 是 ESM-only 包，Electron 主进程 (CJS) 需要动态 import
let yuAcp: typeof import('yu-acp') | null = null

async function getYuAcp() {
  if (!yuAcp) {
    yuAcp = await import('yu-acp')
  }
  return yuAcp
}

interface AcpAgentServerConfig {
  command: string
  args?: string[]
  env?: Record<string, string>
}

interface AcpConfigFile {
  agent_servers: Record<string, AcpAgentServerConfig>
}

// 活跃的 AcpClient 实例
const clients = new Map<string, InstanceType<typeof import('yu-acp').AcpClient>>()
// 活跃的 AcpSession 实例
const sessions = new Map<string, InstanceType<typeof import('yu-acp').AcpSession>>()
// 待处理的权限请求回调
const pendingPermissions = new Map<string, (outcome: import('@agentclientprotocol/sdk').RequestPermissionOutcome) => void>()
// 缓存的配置（按工作区路径）
let cachedConfig: { workspacePath: string; config: AcpConfigFile } | null = null

let mainWindowGetter: (() => BrowserWindow | null) | null = null

function getWindow(): BrowserWindow | null {
  return mainWindowGetter?.() ?? null
}

function sendToRenderer(channel: string, ...args: unknown[]) {
  const win = getWindow()
  if (win && !win.isDestroyed()) {
    win.webContents.send(channel, ...args)
  }
}

/**
 * 将 agent server 名称转化为 slug ID
 */
function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

/**
 * 加载 acp.json 配置文件（带缓存）
 */
async function loadAcpConfig(workspacePath: string): Promise<AcpConfigFile | null> {
  if (cachedConfig && cachedConfig.workspacePath === workspacePath) {
    return cachedConfig.config
  }

  const candidates = [
    path.join(workspacePath, 'acp.json'),
    path.join(os.homedir(), '.config', 'logos', 'acp.json')
  ]

  for (const configPath of candidates) {
    try {
      const content = await fs.readFile(configPath, 'utf-8')
      const config = JSON.parse(content) as AcpConfigFile
      if (config.agent_servers && typeof config.agent_servers === 'object') {
        cachedConfig = { workspacePath, config }
        return config
      }
    } catch {
      // 文件不存在或解析失败，尝试下一个
    }
  }

  return null
}

/**
 * 启动 agent 并创建 session
 */
async function startAgent(agentName: string, workspacePath: string): Promise<void> {
  const { AcpClient } = await getYuAcp()

  // 先加载配置
  const config = await loadAcpConfig(workspacePath)
  if (!config) {
    throw new Error('No acp.json configuration found')
  }

  const serverConfig = config.agent_servers[agentName]
  if (!serverConfig) {
    throw new Error(`Agent server "${agentName}" not found in acp.json`)
  }

  // 如果已有运行中的 client，先停止
  await stopAgent(agentName)

  const agentId = slugify(agentName)

  const client = new AcpClient({
    agent: {
      id: agentId,
      name: agentName,
      version: '1.0.0',
      distribution: {
        binary: {
          command: serverConfig.command,
          args: serverConfig.args
        }
      },
      env: serverConfig.env
    },
    autoRestart: false
  })

  // 监听进程事件
  client.on('process:spawn', () => {
    sendToRenderer('acp:processEvent', { agentName, event: 'spawn' })
    sendToRenderer('acp:agentStatus', { agentName, status: 'running' })
  })

  client.on('process:exit', (code, signal) => {
    sendToRenderer('acp:processEvent', { agentName, event: 'exit', code, signal })
    sendToRenderer('acp:agentStatus', { agentName, status: 'stopped' })
    clients.delete(agentName)
    sessions.delete(agentName)
  })

  client.on('process:error', (error) => {
    sendToRenderer('acp:processEvent', { agentName, event: 'error', message: error.message })
    sendToRenderer('acp:agentStatus', { agentName, status: 'error' })
  })

  client.on('error', (error) => {
    console.error(`[ACP] Client error for "${agentName}":`, error.message)
  })

  // 设置权限请求处理器
  client.setPermissionHandler(async (request) => {
    const requestId = `perm-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

    // 转发到渲染进程
    sendToRenderer('acp:permissionRequest', {
      requestId,
      toolCall: request.toolCall,
      options: request.options,
      sessionId: request.sessionId
    })

    // 等待渲染进程响应
    return new Promise((resolve) => {
      pendingPermissions.set(requestId, (outcome) => {
        resolve({ outcome })
      })
    })
  })

  // 设置文件读取处理器（限制在工作区内）
  client.setFileReadHandler(async (request) => {
    const resolved = path.resolve(request.path)
    if (!resolved.startsWith(workspacePath + path.sep) && resolved !== workspacePath) {
      return { content: '' }
    }
    try {
      const content = await fs.readFile(resolved, 'utf-8')
      return { content }
    } catch {
      return { content: '' }
    }
  })

  // 设置文件写入处理器（限制在工作区内）
  client.setFileWriteHandler(async (request) => {
    const resolved = path.resolve(request.path)
    if (!resolved.startsWith(workspacePath + path.sep) && resolved !== workspacePath) {
      throw new Error(`File write denied: path "${request.path}" is outside workspace`)
    }
    await fs.writeFile(resolved, request.content, 'utf-8')
    return {}
  })

  sendToRenderer('acp:agentStatus', { agentName, status: 'starting' })

  // 启动 agent 进程
  await client.start()
  clients.set(agentName, client)

  // 创建 session
  const session = await client.createSession({
    cwd: workspacePath,
    mcpServers: []
  })

  sessions.set(agentName, session)

  // 监听 session 事件
  session.on('session:update', (notification) => {
    const update = notification.update
    switch (update.sessionUpdate) {
      case 'agent_message_chunk':
        sendToRenderer('acp:messageChunk', { agentName, content: update.content })
        break
      case 'user_message_chunk':
        sendToRenderer('acp:userMessageChunk', { agentName, content: update.content })
        break
      case 'tool_call':
        sendToRenderer('acp:toolCall', {
          agentName,
          toolCallId: update.toolCallId,
          title: update.title,
          kind: update.kind,
          status: update.status,
          content: update.content,
          locations: update.locations
        })
        break
      case 'tool_call_update':
        sendToRenderer('acp:toolCallUpdate', {
          agentName,
          toolCallId: update.toolCallId,
          title: update.title,
          kind: update.kind,
          status: update.status,
          content: update.content,
          locations: update.locations
        })
        break
      case 'plan':
        sendToRenderer('acp:plan', { agentName, entries: update.entries })
        break
      default:
        // 忽略其他 session update 类型
        break
    }
  })

  session.on('error', (error) => {
    console.error(`[ACP] Session error for "${agentName}":`, error.message)
  })
}

/**
 * 停止 agent
 */
async function stopAgent(agentName: string): Promise<void> {
  const session = sessions.get(agentName)
  if (session) {
    try {
      await session.cancel()
    } catch {
      // 忽略取消错误
    }
    sessions.delete(agentName)
  }

  const client = clients.get(agentName)
  if (client) {
    try {
      await client.stop()
    } catch {
      // 忽略停止错误
    }
    clients.delete(agentName)
  }
}

/**
 * 发送 prompt
 */
async function sendPrompt(agentName: string, text: string): Promise<{ stopReason: string }> {
  const session = sessions.get(agentName)
  if (!session) {
    throw new Error(`No active session for agent "${agentName}"`)
  }

  const response = await session.prompt(text)
  sendToRenderer('acp:promptComplete', { agentName, stopReason: response.stopReason })
  return { stopReason: response.stopReason }
}

/**
 * 取消当前 prompt
 */
async function cancelPrompt(agentName: string): Promise<void> {
  const session = sessions.get(agentName)
  if (!session) return
  await session.cancel()
}

/**
 * 注册 ACP IPC 处理程序
 */
export function registerAcpHandlers(getMainWindow: () => BrowserWindow | null) {
  mainWindowGetter = getMainWindow

  ipcMain.handle('acp:loadConfig', async (_event, workspacePath: string) => {
    const config = await loadAcpConfig(workspacePath)
    if (!config) return []
    return Object.keys(config.agent_servers)
  })

  ipcMain.handle('acp:startAgent', async (_event, agentName: string, workspacePath: string) => {
    await startAgent(agentName, workspacePath)
  })

  ipcMain.handle('acp:stopAgent', async (_event, agentName: string) => {
    await stopAgent(agentName)
  })

  ipcMain.handle('acp:prompt', async (_event, agentName: string, text: string) => {
    return await sendPrompt(agentName, text)
  })

  ipcMain.handle('acp:cancel', async (_event, agentName: string) => {
    await cancelPrompt(agentName)
  })

  ipcMain.handle('acp:permissionResponse', async (_event, requestId: string, outcome: import('@agentclientprotocol/sdk').RequestPermissionOutcome) => {
    const resolve = pendingPermissions.get(requestId)
    if (resolve) {
      resolve(outcome)
      pendingPermissions.delete(requestId)
    }
  })

  ipcMain.handle('acp:listRegistryAgents', async () => {
    try {
      const { RegistryClient } = await getYuAcp()
      const registry = new RegistryClient()
      return await registry.listAgents()
    } catch {
      return []
    }
  })
}

/**
 * 清理所有 ACP 客户端
 */
export async function cleanupAcpClients(): Promise<void> {
  // 先取消所有未响应的权限请求
  for (const [requestId, resolve] of pendingPermissions) {
    resolve({ outcome: 'cancelled' } as import('@agentclientprotocol/sdk').RequestPermissionOutcome)
    pendingPermissions.delete(requestId)
  }

  const stopPromises = Array.from(clients.keys()).map(name => stopAgent(name))
  await Promise.allSettled(stopPromises)
  cachedConfig = null
}
