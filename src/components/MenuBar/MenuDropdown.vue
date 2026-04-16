<script setup lang="ts">
import { ref, nextTick } from 'vue'
import type { MenuItem } from '@/config/menuBarConfig'

const props = defineProps<{
  items: MenuItem[]
  x: number
  y: number
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'action', item: MenuItem): void
}>()

const activeSubmenuId = ref<string | null>(null)
const submenuPosition = ref({ x: 0, y: 0 })
const focusedIndex = ref(-1)
const menuRef = ref<HTMLElement | null>(null)

const visibleItems = props.items.filter(item => {
  if (item.when && !item.when()) return false
  return true
})

const handleItemClick = (item: MenuItem) => {
  if (item.separator) return
  if (item.submenu) return
  emit('action', item)
}

const handleItemMouseEnter = (item: MenuItem, event: MouseEvent) => {
  if (item.submenu) {
    activeSubmenuId.value = item.id
    const target = event.currentTarget as HTMLElement
    const rect = target.getBoundingClientRect()
    submenuPosition.value = { x: rect.right, y: rect.top }
  } else {
    activeSubmenuId.value = null
  }
  focusedIndex.value = visibleItems.indexOf(item)
}

const handleKeyDown = (event: KeyboardEvent) => {
  switch (event.key) {
    case 'ArrowDown': {
      event.preventDefault()
      let next = focusedIndex.value + 1
      while (next < visibleItems.length && visibleItems[next].separator) next++
      if (next < visibleItems.length) focusedIndex.value = next
      break
    }
    case 'ArrowUp': {
      event.preventDefault()
      let prev = focusedIndex.value - 1
      while (prev >= 0 && visibleItems[prev].separator) prev--
      if (prev >= 0) focusedIndex.value = prev
      break
    }
    case 'ArrowRight': {
      event.preventDefault()
      const focused = visibleItems[focusedIndex.value]
      if (focused?.submenu) {
        activeSubmenuId.value = focused.id
        const el = menuRef.value?.children[focusedIndex.value] as HTMLElement | undefined
        if (el) {
          const rect = el.getBoundingClientRect()
          submenuPosition.value = { x: rect.right, y: rect.top }
        }
      }
      break
    }
    case 'ArrowLeft':
      event.preventDefault()
      if (activeSubmenuId.value) {
        activeSubmenuId.value = null
      } else {
        emit('close')
      }
      break
    case 'Enter':
    case ' ': {
      event.preventDefault()
      const item = visibleItems[focusedIndex.value]
      if (item && !item.separator) handleItemClick(item)
      break
    }
    case 'Escape':
      event.preventDefault()
      emit('close')
      break
  }
}

const handleSubmenuAction = (item: MenuItem) => {
  emit('action', item)
}

// 用于将快捷键中的 Cmd 替换为平台对应符号
const formatShortcut = (shortcut: string): string => {
  const isMac = window.electronAPI?.platform === 'darwin'
  if (isMac) {
    return shortcut
      .replace(/Cmd\+/g, '⌘')
      .replace(/Shift\+/g, '⇧')
      .replace(/Alt\+/g, '⌥')
      .replace(/Ctrl\+/g, '⌃')
  }
  return shortcut.replace(/Cmd\+/g, 'Ctrl+')
}

nextTick(() => {
  menuRef.value?.focus()
})
</script>

<template>
  <div
    ref="menuRef"
    class="menu-dropdown"
    :style="{ left: x + 'px', top: y + 'px' }"
    tabindex="-1"
    @keydown="handleKeyDown"
  >
    <template v-for="(item, index) in visibleItems" :key="item.id">
      <div v-if="item.separator" class="menu-separator" />
      <div
        v-else
        class="menu-item"
        :class="{ focused: focusedIndex === index, 'has-submenu': !!item.submenu }"
        @click="handleItemClick(item)"
        @mouseenter="handleItemMouseEnter(item, $event)"
      >
        <span class="menu-item-label">{{ item.label }}</span>
        <span v-if="item.shortcut" class="menu-item-shortcut">{{ formatShortcut(item.shortcut) }}</span>
        <span v-if="item.submenu" class="menu-item-arrow">›</span>
      </div>
    </template>
  </div>

  <!-- 子菜单 -->
  <Teleport to="body">
    <MenuDropdown
      v-if="activeSubmenuId"
      :items="visibleItems.find(i => i.id === activeSubmenuId)?.submenu ?? []"
      :x="submenuPosition.x"
      :y="submenuPosition.y"
      @close="activeSubmenuId = null"
      @action="handleSubmenuAction"
    />
  </Teleport>
</template>

<style scoped>
.menu-dropdown {
  position: fixed;
  z-index: 10000;
  min-width: 200px;
  max-width: 360px;
  padding: 4px 0;
  background: var(--mdui-color-surface-container);
  border: 1px solid var(--mdui-color-outline-variant);
  border-radius: 6px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.24);
  outline: none;
}

.menu-item {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 6px 12px;
  cursor: pointer;
  font-size: 13px;
  color: var(--mdui-color-on-surface);
  user-select: none;
}

.menu-item:hover,
.menu-item.focused {
  background: var(--mdui-color-primary);
  color: var(--mdui-color-on-primary);
}

.menu-item-label {
  flex: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.menu-item-shortcut {
  font-size: 12px;
  opacity: 0.7;
  white-space: nowrap;
  margin-left: auto;
}

.menu-item-arrow {
  font-size: 14px;
  margin-left: 8px;
}

.menu-separator {
  height: 1px;
  margin: 4px 8px;
  background: var(--mdui-color-outline-variant);
}
</style>
