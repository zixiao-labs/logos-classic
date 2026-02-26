import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { useUpdateStore } from '@/stores/update'
import UpdateNotificationBar from '@/components/Update/UpdateNotificationBar.vue'

// Mock vue-i18n
vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) => {
      if (params) return `${key}:${JSON.stringify(params)}`
      return key
    }
  })
}))

// Mock mdui icons
vi.mock('@mdui/icons/system-update.js', () => ({}))
vi.mock('@mdui/icons/download.js', () => ({}))
vi.mock('@mdui/icons/restart-alt.js', () => ({}))
vi.mock('@mdui/icons/close.js', () => ({}))

describe('UpdateNotificationBar', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('is not rendered when no update', () => {
    const wrapper = mount(UpdateNotificationBar, { global: { stubs: { 'mdui-icon': true, 'mdui-button': true, 'mdui-button-icon': true } } })
    expect(wrapper.find('.update-notification-bar').exists()).toBe(false)
  })

  it('shows download button when update available', async () => {
    const store = useUpdateStore()
    store.applyStatus({
      status: 'available',
      info: { version: '2.0.0', releaseDate: '2026-02-01', releaseNotes: '' }
    })
    const wrapper = mount(UpdateNotificationBar, {
      global: {
        stubs: { 'mdui-icon': true, 'mdui-button': true, 'mdui-button-icon': true }
      }
    })
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.update-notification-bar').exists()).toBe(true)
    expect(wrapper.find('.update-text').text()).toContain('update.available')
  })

  it('shows progress when downloading', async () => {
    const store = useUpdateStore()
    store.applyStatus({
      status: 'downloading',
      progress: { total: 100, delta: 10, transferred: 60, percent: 60, bytesPerSecond: 512 }
    })
    const wrapper = mount(UpdateNotificationBar, {
      global: {
        stubs: { 'mdui-icon': true, 'mdui-button': true, 'mdui-button-icon': true }
      }
    })
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.progress-track').exists()).toBe(true)
  })
})
