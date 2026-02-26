import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import ExtractVariableDialog from '@/components/Refactor/ExtractVariableDialog.vue'

describe('ExtractVariableDialog', () => {
  it('renders when open', () => {
    const wrapper = mount(ExtractVariableDialog, {
      props: {
        modelValue: true,
        filePath: '/test/file.ts',
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 10 } },
        selectedText: 'foo + bar'
      }
    })
    expect(wrapper.exists()).toBe(true)
  })
})
