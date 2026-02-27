import { defineStore } from 'pinia'
import type { UpdateStoreState } from '@/types/update'

// Module-level unsubscribe handle for the updater status listener
let _unsubHandle: (() => void) | null = null

export const useUpdateStore = defineStore('update', {
  state: (): UpdateStoreState => ({
    status: 'not-available',
    availableUpdate: null,
    progress: null,
    error: null,
    lastChecked: null,
    dismissed: false,
  }),

  getters: {
    isUpdateAvailable: (s) => s.status === 'available' || s.status === 'downloaded',
    isReadyToInstall: (s) => s.status === 'downloaded',
    shouldShowBar: (s): boolean =>
      (['available', 'downloading', 'downloaded'] as string[]).includes(s.status) && !s.dismissed,
  },

  actions: {
    async init() {
      if (!window.electronAPI?.updater) return
      try {
        const current = await window.electronAPI.updater.getStatus()
        if (current) this.applyStatus(current as unknown as Record<string, unknown>)
      } catch {
        // ignore
      }
      _unsubHandle = window.electronAPI.updater.onStatus((state: unknown) => {
        this.applyStatus(state as Record<string, unknown>)
      })
    },

    destroy() {
      if (_unsubHandle) {
        _unsubHandle()
        _unsubHandle = null
      }
    },

    applyStatus(raw: Record<string, unknown>) {
      const status = raw.status as string
      const prevVersion = this.availableUpdate?.version

      if (status === 'available' || status === 'downloaded') {
        const info = raw.info as Record<string, unknown> | undefined
        const newVersion = info?.version as string | undefined
        if (newVersion && newVersion !== prevVersion) {
          this.dismissed = false
        }
        this.availableUpdate = info
          ? {
              version: info.version as string,
              releaseDate: (info.releaseDate as string) ?? '',
              releaseNotes: (info.releaseNotes as string) ?? '',
              mandatory: false,
              hasDelta: false,
            }
          : null
      } else {
        this.availableUpdate = null
      }

      if (status === 'downloading') {
        const progress = raw.progress as Record<string, unknown> | undefined
        this.progress = progress
          ? {
              total: progress.total as number,
              delta: progress.delta as number,
              transferred: progress.transferred as number,
              percent: progress.percent as number,
              bytesPerSecond: progress.bytesPerSecond as number,
            }
          : null
      } else {
        this.progress = null
      }

      this.status = status as UpdateStoreState['status']
      this.error = (raw.error as string) ?? null

      if (status === 'not-available' || status === 'downloaded') {
        this.lastChecked = Date.now()
      }
    },

    async checkForUpdates() {
      if (!window.electronAPI?.updater) return
      await window.electronAPI.updater.check()
    },

    async downloadUpdate() {
      if (!window.electronAPI?.updater) return
      await window.electronAPI.updater.download()
    },

    async installUpdate() {
      if (!window.electronAPI?.updater) return
      await window.electronAPI.updater.install()
    },

    dismiss() {
      this.dismissed = true
    },
  },
})
