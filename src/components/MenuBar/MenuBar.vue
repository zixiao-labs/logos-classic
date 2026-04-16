<script setup lang="ts">
/**
 * VS Code 风格自定义菜单栏
 * macOS: 在流量灯下方渲染，不显示窗口控件
 * Windows/Linux: 显示自定义窗口控件（最小化/最大化/关闭）
 */

import { ref, computed, onMounted, onUnmounted } from 'vue'
import { createMenuBarConfig, type MenuItem, type MenuBarMenu } from '@/config/menuBarConfig'
import MenuDropdown from './MenuDropdown.vue'

import '@mdui/icons/remove.js'
import '@mdui/icons/crop-square.js'
import '@mdui/icons/close.js'
import '@mdui/icons/filter-none.js'

const props = defineProps<{
  commands: Map<string, () => void>
  hasActiveTab: () => boolean
  hasDirtyTabs: () => boolean
  isDebugging: () => boolean
}>()

const isMac = window.electronAPI?.platform === 'darwin'

const menus = computed<MenuBarMenu[]>(() =>
  createMenuBarConfig({
    commands: props.commands,
    hasActiveTab: props.hasActiveTab,
    hasDirtyTabs: props.hasDirtyTabs,
    isDebugging: props.isDebugging,
  })
)

const activeMenuId = ref<string | null>(null)
const dropdownPosition = ref({ x: 0, y: 0 })
const isMaximized = ref(false)
let cleanupMaximizeListener: (() => void) | null = null

onMounted(async () => {
  if (!isMac) {
    isMaximized.value = await window.electronAPI.isMaximized()
    cleanupMaximizeListener = window.electronAPI.onMaximizeChange((maximized: boolean) => {
      isMaximized.value = maximized
    })
  }
  document.addEventListener('click', handleGlobalClick)
})

onUnmounted(() => {
  cleanupMaximizeListener?.()
  document.removeEventListener('click', handleGlobalClick)
})

const handleGlobalClick = () => {
  activeMenuId.value = null
}

const handleMenuClick = (menu: MenuBarMenu, event: MouseEvent) => {
  event.stopPropagation()
  if (activeMenuId.value === menu.id) {
    activeMenuId.value = null
    return
  }
  activeMenuId.value = menu.id
  const target = event.currentTarget as HTMLElement
  const rect = target.getBoundingClientRect()
  dropdownPosition.value = { x: rect.left, y: rect.bottom }
}

const handleMenuKeyActivate = (menu: MenuBarMenu, event: KeyboardEvent) => {
  event.stopPropagation()
  const index = menus.value.findIndex(m => m.id === menu.id)
  if (index !== -1) openMenuByIndex(index)
}

const handleMenuMouseEnter = (menu: MenuBarMenu, event: MouseEvent) => {
  if (activeMenuId.value && activeMenuId.value !== menu.id) {
    activeMenuId.value = menu.id
    const target = event.currentTarget as HTMLElement
    const rect = target.getBoundingClientRect()
    dropdownPosition.value = { x: rect.left, y: rect.bottom }
  }
}

const handleDropdownAction = (item: MenuItem) => {
  activeMenuId.value = null
  if (item.action) {
    item.action()
  }
}

const handleDropdownClose = () => {
  activeMenuId.value = null
}

const activeMenu = computed(() =>
  menus.value.find(m => m.id === activeMenuId.value)
)

// 窗口控件
const handleMinimize = () => window.electronAPI.minimize()
const handleMaximize = () => window.electronAPI.maximize()
const handleClose = () => window.electronAPI.close()

// 辅助函数：通过索引打开菜单并更新位置
const openMenuByIndex = (index: number) => {
  const menu = menus.value[index]
  activeMenuId.value = menu.id
  const el = document.querySelector(`[data-menu-id="${menu.id}"]`) as HTMLElement | null
  if (el) {
    const rect = el.getBoundingClientRect()
    dropdownPosition.value = { x: rect.left, y: rect.bottom }
    el.focus()
  }
}

// 键盘导航
const handleKeyDown = (event: KeyboardEvent) => {
  if (event.key === 'Escape' && activeMenuId.value) {
    activeMenuId.value = null
    return
  }

  // 当菜单未打开时，允许通过 Enter/Space 打开聚焦的菜单项
  if (!activeMenuId.value) {
    const focused = document.activeElement as HTMLElement | null
    const menuId = focused?.getAttribute('data-menu-id')
    if (menuId && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault()
      const index = menus.value.findIndex(m => m.id === menuId)
      if (index !== -1) openMenuByIndex(index)
    }
    return
  }

  const currentIndex = menus.value.findIndex(m => m.id === activeMenuId.value)
  if (event.key === 'ArrowLeft') {
    event.preventDefault()
    const prevIndex = (currentIndex - 1 + menus.value.length) % menus.value.length
    openMenuByIndex(prevIndex)
  } else if (event.key === 'ArrowRight') {
    event.preventDefault()
    const nextIndex = (currentIndex + 1) % menus.value.length
    openMenuByIndex(nextIndex)
  }
}

onMounted(() => {
  document.addEventListener('keydown', handleKeyDown)
})

onUnmounted(() => {
  document.removeEventListener('keydown', handleKeyDown)
})
</script>

<template>
  <div class="menu-bar" :class="{ 'menu-bar-mac': isMac }">
    <!-- macOS: 左侧留空给流量灯 -->
    <div v-if="isMac" class="traffic-light-spacer" />

    <!-- 菜单项 -->
    <div class="menu-items">
      <div
        v-for="menu in menus"
        :key="menu.id"
        :data-menu-id="menu.id"
        class="menu-bar-item"
        :class="{ active: activeMenuId === menu.id }"
        tabindex="0"
        role="menuitem"
        :aria-haspopup="true"
        :aria-expanded="activeMenuId === menu.id"
        @click="handleMenuClick(menu, $event)"
        @mouseenter="handleMenuMouseEnter(menu, $event)"
        @keydown.enter.prevent="handleMenuKeyActivate(menu, $event)"
        @keydown.space.prevent="handleMenuKeyActivate(menu, $event)"
      >
        {{ menu.label }}
      </div>
    </div>

    <!-- 拖拽区域 -->
    <div class="drag-region" />

    <!-- Windows/Linux 窗口控件 -->
    <div v-if="!isMac" class="window-controls">
      <button class="window-control-btn" @click="handleMinimize" title="最小化">
        <mdui-icon-remove style="font-size: 16px;" />
      </button>
      <button class="window-control-btn" @click="handleMaximize" :title="isMaximized ? '还原' : '最大化'">
        <mdui-icon-filter-none v-if="isMaximized" style="font-size: 14px;" />
        <mdui-icon-crop-square v-else style="font-size: 16px;" />
      </button>
      <button class="window-control-btn close-btn" @click="handleClose" title="关闭">
        <mdui-icon-close style="font-size: 16px;" />
      </button>
    </div>
  </div>

  <!-- 下拉菜单 -->
  <Teleport to="body">
    <div v-if="activeMenuId" class="menu-overlay" @click="handleDropdownClose">
      <MenuDropdown
        v-if="activeMenu"
        :items="activeMenu.items"
        :x="dropdownPosition.x"
        :y="dropdownPosition.y"
        @close="handleDropdownClose"
        @action="handleDropdownAction"
        @click.stop
      />
    </div>
  </Teleport>
</template>

<style scoped>
.menu-bar {
  display: flex;
  align-items: center;
  height: 30px;
  background: var(--mdui-color-surface-container);
  border-bottom: 1px solid var(--mdui-color-outline-variant);
  font-size: 13px;
  user-select: none;
  flex-shrink: 0;
}

.menu-bar-mac {
  padding-top: 0;
}

.traffic-light-spacer {
  width: 70px;
  flex-shrink: 0;
}

.menu-items {
  display: flex;
  align-items: center;
  height: 100%;
  -webkit-app-region: no-drag;
}

.menu-bar-item {
  padding: 0 8px;
  height: 100%;
  display: flex;
  align-items: center;
  cursor: pointer;
  color: var(--mdui-color-on-surface);
  border-radius: 4px;
  white-space: nowrap;
}

.menu-bar-item:hover {
  background: var(--mdui-color-surface-container-high);
}

.menu-bar-item.active {
  background: var(--mdui-color-primary);
  color: var(--mdui-color-on-primary);
}

.drag-region {
  flex: 1;
  height: 100%;
  -webkit-app-region: drag;
}

/* Windows/Linux 窗口控件 */
.window-controls {
  display: flex;
  height: 100%;
  -webkit-app-region: no-drag;
}

.window-control-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 46px;
  height: 100%;
  border: none;
  background: transparent;
  color: var(--mdui-color-on-surface);
  cursor: pointer;
}

.window-control-btn:hover {
  background: var(--mdui-color-surface-container-high);
}

.window-control-btn.close-btn:hover {
  background: #e81123;
  color: white;
}

/* 菜单遮罩层 */
.menu-overlay {
  position: fixed;
  inset: 0;
  z-index: 9999;
}
</style>
