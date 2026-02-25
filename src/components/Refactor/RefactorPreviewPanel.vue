<script setup lang="ts">
/**
 * 重构预览面板
 * 展示重构操作将影响的文件和代码差异，允许用户确认或取消
 */

import { ref, computed, watch } from 'vue'
import type { TextEdit, WorkspaceEdit } from '@/types/intelligence'
import '@mdui/icons/check.js'
import '@mdui/icons/close.js'

const props = defineProps<{
  modelValue: boolean
  workspaceEdit: WorkspaceEdit | null
  title: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'apply', edit: WorkspaceEdit): void
  (e: 'cancel'): void
}>()

// 每个文件是否被选中（接受/拒绝）
const fileSelection = ref<Record<string, boolean>>({})

// 展开的文件路径集合
const expandedFiles = ref<Set<string>>(new Set())

// 初始化文件选择状态
watch(() => props.workspaceEdit, (edit) => {
  if (edit) {
    const selection: Record<string, boolean> = {}
    const expanded = new Set<string>()
    for (const filePath of Object.keys(edit.changes)) {
      selection[filePath] = true
      expanded.add(filePath)
    }
    fileSelection.value = selection
    expandedFiles.value = expanded
  }
}, { immediate: true })

// 文件列表
const fileEntries = computed<Array<{ filePath: string; edits: TextEdit[] }>>(() => {
  if (!props.workspaceEdit) return []
  return Object.entries(props.workspaceEdit.changes).map(([filePath, edits]) => ({
    filePath,
    edits
  }))
})

// 选中的文件数量
const selectedCount = computed(() => {
  return Object.values(fileSelection.value).filter(Boolean).length
})

// 总文件数量
const totalCount = computed(() => fileEntries.value.length)

// 总编辑数量
const totalEdits = computed(() => {
  if (!props.workspaceEdit) return 0
  let count = 0
  for (const edits of Object.values(props.workspaceEdit.changes)) {
    count += edits.length
  }
  return count
})

// 获取文件名（路径最后一段）
function getFileName(filePath: string): string {
  return filePath.split('/').pop() || filePath
}

// 获取文件目录（去掉文件名）
function getFileDir(filePath: string): string {
  const parts = filePath.split('/')
  return parts.slice(0, -1).join('/')
}

// 切换文件折叠状态
function toggleExpand(filePath: string) {
  if (expandedFiles.value.has(filePath)) {
    expandedFiles.value.delete(filePath)
  } else {
    expandedFiles.value.add(filePath)
  }
}

// 切换文件选中状态
function toggleFile(filePath: string) {
  fileSelection.value[filePath] = !fileSelection.value[filePath]
}

// 格式化编辑描述
function describeEdit(edit: TextEdit): string {
  const startLine = edit.range.start.line + 1
  const endLine = edit.range.end.line + 1
  const lineRange = startLine === endLine ? `第 ${startLine} 行` : `第 ${startLine}-${endLine} 行`
  return lineRange
}

function close() {
  emit('update:modelValue', false)
  emit('cancel')
}

function applySelected() {
  if (!props.workspaceEdit) return

  const filteredChanges: Record<string, TextEdit[]> = {}
  for (const [filePath, edits] of Object.entries(props.workspaceEdit.changes)) {
    if (fileSelection.value[filePath]) {
      filteredChanges[filePath] = edits
    }
  }

  if (Object.keys(filteredChanges).length === 0) return

  emit('apply', { changes: filteredChanges })
  emit('update:modelValue', false)
}
</script>

<template>
  <mdui-dialog
    :open="modelValue"
    :headline="title || '重构预览'"
    fullscreen
    @closed="close"
  >
    <div class="preview-panel">
      <!-- 统计信息 -->
      <div class="stats-bar">
        <span class="stat">
          {{ totalCount }} 个文件将被修改，共 {{ totalEdits }} 处更改
        </span>
        <span v-if="selectedCount < totalCount" class="stat selected-note">
          （已选择 {{ selectedCount }} 个文件）
        </span>
      </div>

      <!-- 文件列表 -->
      <div class="file-list">
        <div
          v-for="entry in fileEntries"
          :key="entry.filePath"
          class="file-entry"
          :class="{ rejected: !fileSelection[entry.filePath] }"
        >
          <!-- 文件头部 -->
          <div class="file-header" @click="toggleExpand(entry.filePath)">
            <button
              class="toggle-btn"
              :class="{ expanded: expandedFiles.has(entry.filePath) }"
              @click.stop="toggleExpand(entry.filePath)"
              type="button"
              :aria-label="expandedFiles.has(entry.filePath) ? '折叠' : '展开'"
            >
              ▶
            </button>

            <input
              type="checkbox"
              :checked="fileSelection[entry.filePath]"
              @change="toggleFile(entry.filePath)"
              @click.stop
              class="file-checkbox"
            />

            <div class="file-info">
              <span class="file-name">{{ getFileName(entry.filePath) }}</span>
              <span class="file-dir">{{ getFileDir(entry.filePath) }}</span>
            </div>

            <span class="edit-count">{{ entry.edits.length }} 处更改</span>
          </div>

          <!-- 编辑列表 -->
          <div v-if="expandedFiles.has(entry.filePath)" class="edit-list">
            <div
              v-for="(edit, idx) in entry.edits"
              :key="idx"
              class="edit-item"
            >
              <span class="edit-location">{{ describeEdit(edit) }}</span>
              <div class="edit-preview">
                <span class="new-text">{{ edit.newText || '(删除)' }}</span>
              </div>
            </div>
          </div>
        </div>

        <div v-if="fileEntries.length === 0" class="empty-state">
          没有需要预览的更改
        </div>
      </div>
    </div>

    <div slot="action" class="dialog-actions">
      <mdui-button variant="text" @click="close">取消</mdui-button>
      <mdui-button
        variant="filled"
        :disabled="selectedCount === 0"
        @click="applySelected"
      >
        应用更改（{{ selectedCount }} 个文件）
      </mdui-button>
    </div>
  </mdui-dialog>
</template>

<style scoped>
.preview-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  height: 100%;
  min-height: 300px;
}

.stats-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  background: var(--mdui-color-surface-container);
  border-radius: 6px;
  font-size: 13px;
  color: var(--mdui-color-on-surface-variant);
}

.selected-note {
  color: var(--mdui-color-primary);
}

.file-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  overflow-y: auto;
  flex: 1;
}

.file-entry {
  border: 1px solid var(--mdui-color-outline-variant);
  border-radius: 6px;
  overflow: hidden;
}

.file-entry.rejected {
  opacity: 0.5;
}

.file-header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  background: var(--mdui-color-surface-container-low);
  cursor: pointer;
  user-select: none;
}

.file-header:hover {
  background: var(--mdui-color-surface-container);
}

.toggle-btn {
  background: none;
  border: none;
  color: var(--mdui-color-on-surface-variant);
  cursor: pointer;
  font-size: 10px;
  padding: 2px;
  transform: rotate(0deg);
  transition: transform 0.15s;
  line-height: 1;
}

.toggle-btn.expanded {
  transform: rotate(90deg);
}

.file-checkbox {
  cursor: pointer;
  accent-color: var(--mdui-color-primary);
}

.file-info {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
}

.file-name {
  font-size: 13px;
  font-weight: 500;
  color: var(--mdui-color-on-surface);
}

.file-dir {
  font-size: 11px;
  color: var(--mdui-color-on-surface-variant);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.edit-count {
  font-size: 12px;
  color: var(--mdui-color-on-surface-variant);
  white-space: nowrap;
}

.edit-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 12px;
  background: var(--mdui-color-surface);
}

.edit-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px 8px;
  border-left: 2px solid var(--mdui-color-primary);
  background: var(--mdui-color-surface-container-lowest);
  border-radius: 0 4px 4px 0;
}

.edit-location {
  font-size: 11px;
  color: var(--mdui-color-on-surface-variant);
}

.edit-preview {
  font-family: monospace;
  font-size: 12px;
}

.new-text {
  color: var(--mdui-color-on-surface);
  white-space: pre-wrap;
  word-break: break-all;
}

.empty-state {
  text-align: center;
  padding: 32px;
  color: var(--mdui-color-on-surface-variant);
  font-size: 14px;
}

.dialog-actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
}
</style>
