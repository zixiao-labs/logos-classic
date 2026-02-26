import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useUpdateStore } from '@/stores/update'

describe('useUpdateStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('has correct initial state', () => {
    const store = useUpdateStore()
    expect(store.status).toBe('not-available')
    expect(store.availableUpdate).toBeNull()
    expect(store.progress).toBeNull()
    expect(store.dismissed).toBe(false)
    expect(store.shouldShowBar).toBe(false)
  })

  it('shouldShowBar is true when status is available', () => {
    const store = useUpdateStore()
    store.applyStatus({
      status: 'available',
      info: { version: '1.2.3', releaseDate: '2026-02-01', releaseNotes: 'Test' }
    })
    expect(store.status).toBe('available')
    expect(store.availableUpdate?.version).toBe('1.2.3')
    expect(store.shouldShowBar).toBe(true)
  })

  it('dismiss hides the bar', () => {
    const store = useUpdateStore()
    store.applyStatus({
      status: 'available',
      info: { version: '1.2.3', releaseDate: '2026-02-01', releaseNotes: 'Test' }
    })
    expect(store.shouldShowBar).toBe(true)
    store.dismiss()
    expect(store.dismissed).toBe(true)
    expect(store.shouldShowBar).toBe(false)
  })

  it('resets dismissed when a new version is available', () => {
    const store = useUpdateStore()
    store.applyStatus({
      status: 'available',
      info: { version: '1.2.3', releaseDate: '2026-02-01', releaseNotes: '' }
    })
    store.dismiss()
    expect(store.dismissed).toBe(true)

    // Same version — dismissed stays
    store.applyStatus({
      status: 'available',
      info: { version: '1.2.3', releaseDate: '2026-02-01', releaseNotes: '' }
    })
    expect(store.dismissed).toBe(true)

    // New version — dismissed resets
    store.applyStatus({
      status: 'available',
      info: { version: '1.3.0', releaseDate: '2026-03-01', releaseNotes: '' }
    })
    expect(store.dismissed).toBe(false)
  })

  it('tracks download progress', () => {
    const store = useUpdateStore()
    store.applyStatus({
      status: 'downloading',
      progress: { total: 100, delta: 10, transferred: 50, percent: 50, bytesPerSecond: 1024 }
    })
    expect(store.status).toBe('downloading')
    expect(store.progress?.percent).toBe(50)
    expect(store.shouldShowBar).toBe(true)
  })

  it('isReadyToInstall when downloaded', () => {
    const store = useUpdateStore()
    store.applyStatus({
      status: 'downloaded',
      info: { version: '1.2.3', releaseDate: '2026-02-01', releaseNotes: '' }
    })
    expect(store.isReadyToInstall).toBe(true)
    expect(store.isUpdateAvailable).toBe(true)
  })

  it('clears progress when not downloading', () => {
    const store = useUpdateStore()
    store.applyStatus({
      status: 'downloading',
      progress: { total: 100, delta: 10, transferred: 100, percent: 100, bytesPerSecond: 2048 }
    })
    store.applyStatus({ status: 'downloaded', info: { version: '1.2.3', releaseDate: '', releaseNotes: '' } })
    expect(store.progress).toBeNull()
  })
})
