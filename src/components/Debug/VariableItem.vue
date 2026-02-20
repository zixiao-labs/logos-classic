<template>
  <div class="variable-item" :style="{ paddingLeft: `${depth * 16 + 8}px` }">
    <div
      class="variable-row"
      @click="handleClick"
      @contextmenu.prevent="openContextMenu"
    >
      <!-- 展开/折叠图标 -->
      <span class="expand-icon" v-if="hasChildren">
        <mdui-icon-keyboard-arrow-down v-if="expanded"></mdui-icon-keyboard-arrow-down>
        <mdui-icon-keyboard-arrow-right v-else></mdui-icon-keyboard-arrow-right>
      </span>
      <span class="expand-icon placeholder" v-else></span>

      <!-- 变量名 -->
      <span class="variable-name">{{ variable.name }}</span>

      <!-- 类型 -->
      <span class="variable-type" v-if="variable.type">{{ variable.type }}</span>

      <!-- 值 (editable) -->
      <input
        v-if="editing"
        class="variable-edit-input"
        v-model="editValue"
        @keydown.enter="confirmEdit"
        @keydown.escape="cancelEdit"
        @blur="cancelEdit"
        @keydown.stop
        autofocus
      />
      <span
        v-else
        class="variable-value"
        :class="[valueClass, { 'edit-success': editSuccess }]"
        @dblclick="startEditing"
      >{{ displayValue }}</span>
    </div>

    <!-- 子变量 -->
    <div v-if="expanded && children.length > 0" class="children">
      <VariableItem
        v-for="child in children"
        :key="child.name"
        :variable="child"
        :depth="depth + 1"
        :parent-variables-ref="variable.variablesReference"
        @expand="$emit('expand', $event)"
      />
    </div>
  </div>

  <!-- 右键上下文菜单 (Teleport to body to avoid overflow clipping) -->
  <Teleport to="body">
    <div
      v-if="contextMenuVisible"
      class="var-context-menu"
      :style="{ left: `${contextMenuX}px`, top: `${contextMenuY}px` }"
      @click.stop
    >
      <div class="menu-item" @click="contextAddWatch">
        <span class="menu-icon">👁</span>
        添加到监视
      </div>

      <template v-if="isPaused && supportsDataBreakpoints">
        <div class="menu-separator"></div>
        <div class="menu-label">添加数据断点 (Watchpoint)</div>
        <div class="menu-item" :class="{ disabled: watchpointLoading }" @click="addWatchpoint('read')">
          <span class="menu-icon">📖</span>
          {{ watchpointLoading ? '检查中…' : '读取时中断' }}
        </div>
        <div class="menu-item" :class="{ disabled: watchpointLoading }" @click="addWatchpoint('write')">
          <span class="menu-icon">✏️</span>
          {{ watchpointLoading ? '检查中…' : '写入时中断' }}
        </div>
        <div class="menu-item" :class="{ disabled: watchpointLoading }" @click="addWatchpoint('readWrite')">
          <span class="menu-icon">🔄</span>
          {{ watchpointLoading ? '检查中…' : '读写时中断' }}
        </div>
        <div v-if="watchpointError" class="menu-error">{{ watchpointError }}</div>
      </template>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, computed, onUnmounted } from 'vue'
import { useDebugStore, type DebugVariable, type DataBreakpointAccessType } from '@/stores/debug'

const props = defineProps<{
  variable: DebugVariable
  depth: number
  parentVariablesRef: number
}>()

const emit = defineEmits<{
  (e: 'expand', variablesRef: number): void
}>()

const debugStore = useDebugStore()

const expanded = ref(false)
const editing = ref(false)
const editValue = ref('')
const editSuccess = ref(false)

// ============ Context Menu State ============

const contextMenuVisible = ref(false)
const contextMenuX = ref(0)
const contextMenuY = ref(0)
const watchpointLoading = ref(false)
const watchpointError = ref<string | null>(null)

const isPaused = computed(() => debugStore.isPaused)

const supportsDataBreakpoints = computed(() =>
  debugStore.activeSession?.capabilities?.supportsDataBreakpoints === true
)

function openContextMenu(event: MouseEvent) {
  watchpointError.value = null

  // Position the menu near the cursor, but keep it within the viewport
  const menuWidth = 220
  const menuHeight = isPaused.value && supportsDataBreakpoints.value ? 190 : 60
  const x = Math.min(event.clientX, window.innerWidth - menuWidth - 8)
  const y = Math.min(event.clientY, window.innerHeight - menuHeight - 8)

  contextMenuX.value = x
  contextMenuY.value = y
  contextMenuVisible.value = true

  // Close on next click anywhere outside
  const closeHandler = () => {
    contextMenuVisible.value = false
    document.removeEventListener('click', closeHandler, true)
    document.removeEventListener('contextmenu', closeHandler, true)
  }
  // Use capture so we intercept before any other handler
  document.addEventListener('click', closeHandler, true)
  document.addEventListener('contextmenu', closeHandler, true)
}

function contextAddWatch() {
  contextMenuVisible.value = false
  const expression = (props.variable as DebugVariable & { evaluateName?: string }).evaluateName || props.variable.name
  const api = window.electronAPI?.debug
  if (api) {
    api.addWatch(expression)
  }
}

async function addWatchpoint(accessType: DataBreakpointAccessType) {
  if (watchpointLoading.value) return
  contextMenuVisible.value = false
  watchpointError.value = null
  watchpointLoading.value = true

  try {
    const info = await debugStore.getDataBreakpointInfo(
      props.parentVariablesRef,
      props.variable.name,
      debugStore.currentFrameId ?? undefined
    )

    if (!info || info.dataId === null) {
      // Re-open menu to show error
      watchpointError.value = info?.description || '该变量不支持数据断点'
      contextMenuVisible.value = true
      return
    }

    // Check if the requested access type is supported
    if (info.accessTypes && info.accessTypes.length > 0 && !info.accessTypes.includes(accessType)) {
      watchpointError.value = `不支持 '${accessType}' 访问类型。支持: ${info.accessTypes.join(', ')}`
      contextMenuVisible.value = true
      return
    }

    await debugStore.addDataBreakpoint(info.dataId, props.variable.name, accessType)
  } catch (err) {
    watchpointError.value = (err as Error).message || '添加数据断点失败'
    contextMenuVisible.value = true
  } finally {
    watchpointLoading.value = false
  }
}

onUnmounted(() => {
  contextMenuVisible.value = false
})

// ============ Edit ============

function startEditing() {
  // Only allow editing leaf/primitive values (no children to expand)
  if (props.variable.variablesReference > 0) return
  editing.value = true
  editValue.value = props.variable.value
}

async function confirmEdit() {
  const api = window.electronAPI?.debug
  if (!api) return

  try {
    const result = await api.setVariable(
      props.parentVariablesRef,
      props.variable.name,
      editValue.value
    )
    if (result.success && result.data) {
      // Trigger a flash effect
      editSuccess.value = true
      setTimeout(() => { editSuccess.value = false }, 600)
    }
  } catch {
    // Ignore errors
  }
  editing.value = false
}

function cancelEdit() {
  editing.value = false
}

// ============ Tree ============

const hasChildren = computed(() => {
  return props.variable.variablesReference > 0
})

const children = computed(() => {
  if (!hasChildren.value || !expanded.value) return []
  return debugStore.getVariables(props.variable.variablesReference)
})

const displayValue = computed(() => {
  const value = props.variable.value
  // 截断过长的值
  if (value.length > 100) {
    return value.substring(0, 100) + '...'
  }
  return value
})

const valueClass = computed(() => {
  const value = props.variable.value
  const type = props.variable.type?.toLowerCase() || ''

  if (type.includes('string') || value.startsWith('"') || value.startsWith("'")) {
    return 'string'
  }
  if (type.includes('number') || type.includes('int') || type.includes('float') || !isNaN(Number(value))) {
    return 'number'
  }
  if (value === 'true' || value === 'false' || type.includes('bool')) {
    return 'boolean'
  }
  if (value === 'null' || value === 'undefined' || value === 'None') {
    return 'null'
  }
  if (type.includes('function') || value.startsWith('ƒ') || value.startsWith('function')) {
    return 'function'
  }
  return 'object'
})

function handleClick() {
  if (hasChildren.value) {
    expanded.value = !expanded.value
    if (expanded.value) {
      emit('expand', props.variable.variablesReference)
    }
  }
}
</script>

<style scoped>
.variable-item {
  font-family: 'SF Mono', Monaco, Consolas, monospace;
  font-size: 12px;
}

.variable-row {
  display: flex;
  align-items: center;
  padding: 2px 4px;
  cursor: default;
  gap: 4px;
}

.variable-row:hover {
  background: var(--mdui-color-surface-container-highest);
}

.expand-icon {
  width: 16px;
  height: 16px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.expand-icon.placeholder {
  visibility: hidden;
}

.variable-name {
  color: var(--mdui-color-primary);
  flex-shrink: 0;
}

.variable-type {
  color: var(--mdui-color-outline);
  font-size: 10px;
  margin-left: 4px;
}

.variable-value {
  margin-left: auto;
  text-align: right;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 200px;
  cursor: default;
  transition: background-color 0.3s;
}

.variable-value.edit-success {
  background: rgba(0, 200, 0, 0.2);
  border-radius: 2px;
}

.variable-value.string {
  color: var(--logos-syntax-string, #ce9178);
}

.variable-value.number {
  color: var(--logos-syntax-number, #b5cea8);
}

.variable-value.boolean {
  color: var(--logos-syntax-keyword, #569cd6);
}

.variable-value.null {
  color: var(--mdui-color-on-surface-variant, #808080);
  font-style: italic;
}

.variable-value.function {
  color: var(--logos-syntax-function, #dcdcaa);
}

.variable-value.object {
  color: var(--mdui-color-on-surface);
}

.variable-edit-input {
  flex: 1;
  min-width: 60px;
  margin-left: auto;
  padding: 1px 4px;
  font-family: inherit;
  font-size: inherit;
  background: var(--mdui-color-surface-container);
  color: var(--mdui-color-on-surface);
  border: 1px solid var(--mdui-color-primary);
  border-radius: 2px;
  outline: none;
}

.children {
  border-left: 1px solid var(--mdui-color-outline-variant);
  margin-left: 12px;
}

/* Context menu — rendered outside the component via Teleport */
.var-context-menu {
  position: fixed;
  z-index: 9999;
  min-width: 200px;
  background: rgb(var(--mdui-color-surface-container-high));
  border: 1px solid var(--mdui-color-outline-variant);
  border-radius: 8px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2);
  padding: 4px 0;
  font-family: system-ui, -apple-system, sans-serif;
  font-size: 13px;
}

.menu-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 16px;
  color: var(--mdui-color-on-surface);
  cursor: pointer;
  user-select: none;
}

.menu-item:hover:not(.disabled) {
  background: var(--mdui-color-surface-container-highest);
}

.menu-item.disabled {
  opacity: 0.5;
  cursor: default;
}

.menu-icon {
  font-size: 14px;
  width: 18px;
  text-align: center;
}

.menu-separator {
  height: 1px;
  background: var(--mdui-color-outline-variant);
  margin: 4px 0;
}

.menu-label {
  padding: 4px 16px 2px;
  font-size: 11px;
  color: var(--mdui-color-outline);
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.menu-error {
  padding: 4px 16px;
  font-size: 11px;
  color: var(--mdui-color-error);
  word-break: break-word;
  max-width: 200px;
}
</style>
