<template>
  <mdui-dialog
    :open="isOpen"
    @closed="handleClose"
    class="adapter-install-dialog"
  >
    <span slot="headline">缺少调试适配器</span>

    <div class="dialog-content">
      <div class="adapter-type">
        <mdui-icon-warning class="warn-icon"></mdui-icon-warning>
        <span>无法找到 <strong>{{ adapterDisplayName }}</strong> 调试适配器。</span>
      </div>

      <p class="description">
        请按照以下步骤安装所需的调试工具，然后重新启动调试会话。
      </p>

      <div class="install-steps">
        <div class="steps-header">安装步骤：</div>
        <pre class="code-block"><code>{{ stepsText }}</code></pre>
        <mdui-button
          variant="text"
          size="small"
          class="copy-btn"
          @click="copySteps"
        >
          <mdui-icon-content-copy slot="icon"></mdui-icon-content-copy>
          {{ copied ? '已复制' : '复制命令' }}
        </mdui-button>
      </div>

      <div v-if="instructions?.url" class="doc-link">
        <mdui-icon-open-in-new class="link-icon"></mdui-icon-open-in-new>
        <a :href="instructions.url" @click.prevent="openExternal(instructions.url!)">
          查看文档
        </a>
      </div>
    </div>

    <mdui-button slot="action" @click="handleClose">关闭</mdui-button>
  </mdui-dialog>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useDebugStore } from '@/stores/debug'

const debugStore = useDebugStore()

const isOpen = computed(() => debugStore.adapterInstallPrompt !== null)

const instructions = computed(() => debugStore.adapterInstallPrompt?.instructions ?? null)
const adapterType = computed(() => debugStore.adapterInstallPrompt?.type ?? '')

const adapterDisplayName = computed(() => {
  const names: Record<string, string> = {
    python: 'Python (debugpy)',
    go: 'Go (Delve/dlv)',
    lldb: 'C/C++ LLDB',
    cppdbg: 'C/C++ GDB (cppdbg)',
    node: 'Node.js (js-debug)',
    chrome: 'Chrome (js-debug)'
  }
  return names[adapterType.value] || adapterType.value
})

const stepsText = computed(() =>
  (instructions.value?.steps ?? []).join('\n')
)

const copied = ref(false)

async function copySteps() {
  try {
    await navigator.clipboard.writeText(stepsText.value)
    copied.value = true
    setTimeout(() => { copied.value = false }, 2000)
  } catch {
    // Clipboard write failed (non-HTTPS or permission denied)
  }
}

function openExternal(url: string) {
  window.electronAPI?.openExternal?.(url)
}

function handleClose() {
  debugStore.dismissInstallPrompt()
}
</script>

<style scoped>
.adapter-install-dialog {
  --mdui-comp-dialog-max-width: 520px;
}

.dialog-content {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 8px 0;
}

.adapter-type {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 14px;
  color: var(--mdui-color-on-surface);
}

.warn-icon {
  color: var(--mdui-color-error);
  font-size: 22px;
  flex-shrink: 0;
}

.description {
  font-size: 13px;
  color: var(--mdui-color-on-surface-variant);
  margin: 0;
  line-height: 1.5;
}

.install-steps {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.steps-header {
  font-size: 13px;
  font-weight: 500;
  color: var(--mdui-color-on-surface);
}

.code-block {
  background: var(--mdui-color-surface-container);
  border: 1px solid var(--mdui-color-outline-variant);
  border-radius: 6px;
  padding: 12px 16px;
  margin: 0;
  overflow-x: auto;
  font-family: 'SF Mono', Monaco, Consolas, monospace;
  font-size: 12px;
  line-height: 1.6;
  color: var(--mdui-color-on-surface);
  white-space: pre;
}

.copy-btn {
  align-self: flex-start;
}

.doc-link {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}

.link-icon {
  font-size: 16px;
  color: var(--mdui-color-primary);
}

.doc-link a {
  color: var(--mdui-color-primary);
  text-decoration: none;
}

.doc-link a:hover {
  text-decoration: underline;
}
</style>
