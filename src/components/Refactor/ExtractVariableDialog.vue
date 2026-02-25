<script setup lang="ts">
/**
 * 提取变量对话框
 * 用于将选中表达式提取为变量
 */

import { ref, computed, watch } from 'vue'
import type { Range, WorkspaceEdit } from '@/types/intelligence'
import '@mdui/icons/data-object.js'

const props = defineProps<{
  modelValue: boolean
  filePath: string
  range: Range
  selectedText: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'extracted', edit: WorkspaceEdit): void
}>()

// 根据选中文本生成合理的默认变量名
const defaultName = computed(() => {
  const text = props.selectedText.trim()
  if (!text) return 'newVariable'
  // 取第一个单词并小写
  const first = text.split(/[\s\W]+/)[0] || 'newVariable'
  return first.charAt(0).toLowerCase() + first.slice(1)
})

const variableName = ref('')
const isLoading = ref(false)
const errorMessage = ref('')

// 当对话框打开时重置状态
watch(() => props.modelValue, (open) => {
  if (open) {
    variableName.value = defaultName.value
    isLoading.value = false
    errorMessage.value = ''
  }
})

function close() {
  emit('update:modelValue', false)
}

async function confirm() {
  const name = variableName.value.trim()
  if (!name) {
    errorMessage.value = '请输入变量名'
    return
  }

  isLoading.value = true
  errorMessage.value = ''

  try {
    const result = await window.electronAPI.intelligence.applyRefactor(
      props.filePath,
      props.range,
      'refactor.Extract Symbol.constant_scope_0'
    )

    if (result) {
      emit('extracted', result)
      close()
    } else {
      errorMessage.value = '无法提取变量，请检查选中的代码'
    }
  } catch (err) {
    errorMessage.value = '提取变量时发生错误'
  } finally {
    isLoading.value = false
  }
}
</script>

<template>
  <mdui-dialog
    :open="modelValue"
    headline="提取变量"
    @closed="close"
  >
    <div class="dialog-content">
      <div class="preview-section">
        <div class="preview-label">选中的表达式</div>
        <div class="preview-code">{{ selectedText }}</div>
      </div>

      <mdui-text-field
        :value="variableName"
        label="变量名"
        :disabled="isLoading"
        @input="variableName = ($event.target as HTMLInputElement).value"
        @keydown.enter="confirm"
        autofocus
      ></mdui-text-field>

      <div v-if="errorMessage" class="error-message">{{ errorMessage }}</div>
    </div>

    <div slot="action" class="dialog-actions">
      <mdui-button variant="text" :disabled="isLoading" @click="close">取消</mdui-button>
      <mdui-button variant="filled" :disabled="isLoading || !variableName.trim()" @click="confirm">
        <mdui-circular-progress v-if="isLoading" style="width:16px;height:16px;margin-right:6px;"></mdui-circular-progress>
        提取
      </mdui-button>
    </div>
  </mdui-dialog>
</template>

<style scoped>
.dialog-content {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 360px;
  padding: 8px 0;
}

.preview-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.preview-label {
  font-size: 12px;
  color: var(--mdui-color-on-surface-variant);
  font-weight: 500;
  text-transform: uppercase;
}

.preview-code {
  font-family: monospace;
  font-size: 13px;
  padding: 8px 12px;
  background: var(--mdui-color-surface-container);
  border-radius: 6px;
  color: var(--mdui-color-on-surface);
  white-space: pre-wrap;
  word-break: break-all;
  max-height: 80px;
  overflow-y: auto;
}

.error-message {
  font-size: 13px;
  color: var(--mdui-color-error);
}

.dialog-actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
}
</style>
