<script setup lang="ts">
/**
 * 重命名对话框
 * 用于安全重命名符号（影响所有引用）
 */

import { ref, watch } from 'vue'
import type { Position, WorkspaceEdit } from '@/types/intelligence'
import '@mdui/icons/drive-file-rename-outline.js'

const props = defineProps<{
  modelValue: boolean
  filePath: string
  position: Position
  currentName: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'renamed', edit: WorkspaceEdit): void
}>()

const newName = ref('')
const isLoading = ref(false)
const errorMessage = ref('')

// 当对话框打开时重置状态
watch(() => props.modelValue, (open) => {
  if (open) {
    newName.value = props.currentName
    isLoading.value = false
    errorMessage.value = ''
  }
})

function close() {
  emit('update:modelValue', false)
}

async function confirm() {
  const name = newName.value.trim()
  if (!name) {
    errorMessage.value = '请输入新名称'
    return
  }
  if (name === props.currentName) {
    errorMessage.value = '新名称与当前名称相同'
    return
  }

  isLoading.value = true
  errorMessage.value = ''

  try {
    const result = await window.electronAPI.intelligence.rename(
      props.filePath,
      props.position,
      name
    )

    if (result) {
      emit('renamed', result)
      close()
    } else {
      errorMessage.value = '无法重命名，请确认光标位于有效符号上'
    }
  } catch (err) {
    errorMessage.value = '重命名时发生错误'
  } finally {
    isLoading.value = false
  }
}
</script>

<template>
  <mdui-dialog
    :open="modelValue"
    headline="重命名符号"
    @closed="close"
  >
    <div class="dialog-content">
      <div class="rename-description">
        重命名将影响所有引用此符号的位置
      </div>

      <mdui-text-field
        :value="newName"
        label="新名称"
        :disabled="isLoading"
        @input="newName = ($event.target as HTMLInputElement).value"
        @keydown.enter="confirm"
        autofocus
      ></mdui-text-field>

      <div v-if="errorMessage" class="error-message">{{ errorMessage }}</div>
    </div>

    <div slot="action" class="dialog-actions">
      <mdui-button variant="text" :disabled="isLoading" @click="close">取消</mdui-button>
      <mdui-button variant="filled" :disabled="isLoading || !newName.trim()" @click="confirm">
        <mdui-circular-progress v-if="isLoading" style="width:16px;height:16px;margin-right:6px;"></mdui-circular-progress>
        重命名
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

.rename-description {
  font-size: 13px;
  color: var(--mdui-color-on-surface-variant);
  line-height: 1.5;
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
