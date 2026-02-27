/**
 * IPC handlers for the Agent panel (Claude Code integration)
 */
import { ipcMain, BrowserWindow } from 'electron'
import {
  getOrCreateSession,
  resetSession,
  abortActiveGeneration,
  sendMessage
} from './agentService'
import type { AgentCallSettings } from '../../src/types/agent'

export function registerAgentHandlers(getMainWindow: () => BrowserWindow | null): void {
  /** Create or reuse a session for a workspace folder, returns session key */
  ipcMain.handle('agent:get-session', (_event, workspaceFolder: string) => {
    return getOrCreateSession(workspaceFolder)
  })

  /** Reset session history for a workspace folder */
  ipcMain.handle('agent:reset-session', (_event, workspaceFolder: string) => {
    resetSession(workspaceFolder)
  })

  /** Abort the currently running generation */
  ipcMain.handle('agent:abort', () => {
    abortActiveGeneration()
  })

  /**
   * Send a message to Claude Code.
   * Streams events back to the renderer via 'agent:event' until done.
   */
  ipcMain.handle(
    'agent:send-message',
    async (_event, workspaceFolder: string, message: string, settings: AgentCallSettings) => {
      const mainWindow = getMainWindow()
      if (!mainWindow) return

      try {
        await sendMessage(workspaceFolder, message, settings, (streamEvent) => {
          if (!mainWindow.isDestroyed()) {
            mainWindow.webContents.send('agent:event', streamEvent)
          }
        })
        // Signal completion
        if (!mainWindow.isDestroyed()) {
          mainWindow.webContents.send('agent:done', { error: null })
        }
      } catch (error) {
        if (!mainWindow.isDestroyed()) {
          mainWindow.webContents.send('agent:done', {
            error: (error as Error).message
          })
        }
      }
    }
  )
}
