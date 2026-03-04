/**
 * Agent 状态管理
 * 管理 ACP agent 的状态和消息
 */

import { defineStore } from 'pinia'
import { useFileExplorerStore } from '@/stores/fileExplorer'
import type {
  AgentMessage,
  AgentToolCall,
  AgentPlan,
  AgentPendingPermission,
  AgentInfo,
  AgentStatus
} from '@/types/agent'

interface AgentState {
  /** 已配置的 agent 服务器 */
  agents: Record<string, AgentInfo>
  /** 当前活跃的 agent */
  activeAgent: string | null
  /** 对话消息 */
  messages: AgentMessage[]
  /** 是否正在流式输出 */
  isStreaming: boolean
  /** 当前计划 */
  currentPlan: AgentPlan | null
  /** 待处理的权限请求 */
  pendingPermission: AgentPendingPermission | null
  /** 配置是否已加载 */
  configLoaded: boolean
}

let unsubscribers: Array<() => void> = []

export const useAgentStore = defineStore('agent', {
  state: (): AgentState => ({
    agents: {},
    activeAgent: null,
    messages: [],
    isStreaming: false,
    currentPlan: null,
    pendingPermission: null,
    configLoaded: false
  }),

  getters: {
    activeAgentInfo: (state): AgentInfo | null => {
      if (!state.activeAgent) return null
      return state.agents[state.activeAgent] ?? null
    },

    agentNames: (state): string[] => {
      return Object.keys(state.agents)
    },

    hasAgents: (state): boolean => {
      return Object.keys(state.agents).length > 0
    }
  },

  actions: {
    /**
     * 加载 acp.json 配置
     */
    async loadConfig(workspacePath: string) {
      if (!window.electronAPI?.acp) return

      try {
        const names = await window.electronAPI.acp.loadConfig(workspacePath)
        const agents: Record<string, AgentInfo> = {}
        for (const name of names) {
          agents[name] = { name, status: 'stopped' }
        }
        this.agents = agents
        this.configLoaded = true
      } catch (error) {
        console.error('[Agent] Failed to load config:', error)
      }
    },

    /**
     * 启动 agent 并订阅事件
     */
    async startAgent(name: string, workspacePath: string) {
      if (!window.electronAPI?.acp) return

      this.activeAgent = name
      this.messages = []
      this.currentPlan = null
      this.pendingPermission = null

      // 先取消旧订阅
      this._unsubscribeAll()

      // 订阅事件
      this._subscribeEvents(name)

      try {
        await window.electronAPI.acp.startAgent(name, workspacePath)
      } catch (error) {
        console.error('[Agent] Failed to start agent:', error)
        if (this.agents[name]) {
          this.agents[name].status = 'error'
        }
      }
    },

    /**
     * 停止 agent
     */
    async stopAgent(name: string) {
      if (!window.electronAPI?.acp) return

      try {
        await window.electronAPI.acp.stopAgent(name)
      } catch (error) {
        console.error('[Agent] Failed to stop agent:', error)
      }

      if (this.activeAgent === name) {
        this.isStreaming = false
        this.pendingPermission = null
      }
    },

    /**
     * 发送 prompt
     */
    async sendPrompt(text: string) {
      if (!window.electronAPI?.acp || !this.activeAgent) return

      // 添加用户消息
      const userMessage: AgentMessage = {
        id: `msg-${Date.now()}-user`,
        role: 'user',
        text,
        toolCalls: [],
        status: 'complete'
      }
      this.messages.push(userMessage)

      // 创建助手消息占位
      const assistantMessage: AgentMessage = {
        id: `msg-${Date.now()}-assistant`,
        role: 'assistant',
        text: '',
        toolCalls: [],
        status: 'streaming'
      }
      this.messages.push(assistantMessage)
      this.isStreaming = true

      try {
        await window.electronAPI.acp.prompt(this.activeAgent, text)
      } catch (error) {
        console.error('[Agent] Prompt error:', error)
        this.isStreaming = false
        // 标记最后一条消息为完成
        const lastMsg = this.messages[this.messages.length - 1]
        if (lastMsg && lastMsg.role === 'assistant') {
          lastMsg.status = 'complete'
          if (!lastMsg.text) {
            lastMsg.text = `Error: ${error instanceof Error ? error.message : String(error)}`
          }
        }
      }
    },

    /**
     * 取消当前 prompt
     */
    async cancel() {
      if (!window.electronAPI?.acp || !this.activeAgent) return

      try {
        await window.electronAPI.acp.cancel(this.activeAgent)
      } catch (error) {
        console.error('[Agent] Cancel error:', error)
      }
    },

    /**
     * 响应权限请求
     */
    async respondPermission(requestId: string, outcome: { outcome: 'cancelled' } | { outcome: 'selected'; optionId: string }) {
      if (!window.electronAPI?.acp) return

      try {
        await window.electronAPI.acp.permissionResponse(requestId, outcome)
      } catch (error) {
        console.error('[Agent] Permission response error:', error)
      }

      this.pendingPermission = null
    },

    /**
     * 重置对话
     */
    async resetConversation() {
      if (!window.electronAPI?.acp || !this.activeAgent) return

      const currentAgent = this.activeAgent
      const workspacePath = useFileExplorerStore().rootPath

      this.messages = []
      this.currentPlan = null
      this.pendingPermission = null
      this.isStreaming = false

      // 重启 session：停止再启动
      if (workspacePath) {
        try {
          await this.stopAgent(currentAgent)
          await this.startAgent(currentAgent, workspacePath)
        } catch (error) {
          console.error('[Agent] Reset error:', error)
        }
      }
    },

    /**
     * 订阅 IPC 事件
     */
    _subscribeEvents(agentName: string) {
      const api = window.electronAPI?.acp
      if (!api) return

      unsubscribers.push(
        api.onMessageChunk((data) => {
          if (data.agentName !== agentName) return
          const lastMsg = this._getLastAssistantMessage()
          if (lastMsg && data.content?.type === 'text' && data.content.text) {
            lastMsg.text += data.content.text
          }
        })
      )

      unsubscribers.push(
        api.onToolCall((data) => {
          if (data.agentName !== agentName) return
          const lastMsg = this._getLastAssistantMessage()
          if (lastMsg) {
            const toolCall: AgentToolCall = {
              toolCallId: data.toolCallId,
              title: data.title,
              kind: data.kind as AgentToolCall['kind'],
              status: data.status as AgentToolCall['status'],
              content: data.content as AgentToolCall['content'],
              locations: data.locations as AgentToolCall['locations']
            }
            lastMsg.toolCalls.push(toolCall)
          }
        })
      )

      unsubscribers.push(
        api.onToolCallUpdate((data) => {
          if (data.agentName !== agentName) return
          const lastMsg = this._getLastAssistantMessage()
          if (!lastMsg) return

          const existing = lastMsg.toolCalls.find(tc => tc.toolCallId === data.toolCallId)
          if (existing) {
            if (data.title != null) existing.title = data.title
            if (data.kind != null) existing.kind = data.kind as AgentToolCall['kind']
            if (data.status != null) existing.status = data.status as AgentToolCall['status']
            if (data.content != null) existing.content = data.content as AgentToolCall['content']
            if (data.locations != null) existing.locations = data.locations as AgentToolCall['locations']
          }
        })
      )

      unsubscribers.push(
        api.onPlan((data) => {
          if (data.agentName !== agentName) return
          this.currentPlan = {
            entries: data.entries.map(e => ({
              content: e.content,
              priority: e.priority as 'high' | 'medium' | 'low',
              status: e.status as 'pending' | 'in_progress' | 'completed'
            }))
          }
          // 也把计划附加到最后一条助手消息
          const lastMsg = this._getLastAssistantMessage()
          if (lastMsg) {
            lastMsg.plan = this.currentPlan
          }
        })
      )

      unsubscribers.push(
        api.onPromptComplete((data) => {
          if (data.agentName !== agentName) return
          this.isStreaming = false
          const lastMsg = this._getLastAssistantMessage()
          if (lastMsg) {
            lastMsg.status = 'complete'
          }
        })
      )

      unsubscribers.push(
        api.onAgentStatus((data) => {
          if (data.agentName !== agentName) return
          if (this.agents[agentName]) {
            this.agents[agentName].status = data.status as AgentStatus
          }
        })
      )

      unsubscribers.push(
        api.onPermissionRequest((data) => {
          this.pendingPermission = {
            requestId: data.requestId,
            toolCall: {
              toolCallId: data.toolCall?.toolCallId ?? '',
              title: data.toolCall?.title ?? '',
              kind: data.toolCall?.kind as AgentToolCall['kind'],
              status: data.toolCall?.status as AgentToolCall['status']
            },
            options: data.options.map(o => ({
              optionId: o.optionId,
              name: o.name,
              kind: o.kind as AgentPendingPermission['options'][0]['kind']
            }))
          }
        })
      )
    },

    /**
     * 获取最后一条助手消息
     */
    _getLastAssistantMessage(): AgentMessage | null {
      for (let i = this.messages.length - 1; i >= 0; i--) {
        if (this.messages[i].role === 'assistant') return this.messages[i]
      }
      return null
    },

    /**
     * 取消所有事件订阅
     */
    _unsubscribeAll() {
      for (const unsub of unsubscribers) {
        unsub()
      }
      unsubscribers = []
    }
  }
})
