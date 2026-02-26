<script setup lang="ts">
import { useUpdateStore } from '@/stores/update'
import { useI18n } from 'vue-i18n'
import '@mdui/icons/system-update.js'
import '@mdui/icons/download.js'
import '@mdui/icons/restart-alt.js'
import '@mdui/icons/close.js'

const updateStore = useUpdateStore()
const { t } = useI18n()
</script>

<template>
  <Transition name="update-bar">
    <div
      v-if="updateStore.shouldShowBar"
      class="update-notification-bar"
    >
      <mdui-icon name="system-update" class="update-icon"></mdui-icon>

      <!-- Available state -->
      <template v-if="updateStore.status === 'available'">
        <span class="update-text">
          {{ t('update.available', { version: updateStore.availableUpdate?.version ?? '' }) }}
        </span>
        <mdui-button
          variant="tonal"
          class="update-action-btn"
          @click="updateStore.downloadUpdate()"
        >
          <mdui-icon slot="icon" name="download"></mdui-icon>
          {{ t('update.downloadNow') }}
        </mdui-button>
      </template>

      <!-- Downloading state -->
      <template v-else-if="updateStore.status === 'downloading'">
        <span class="update-text">
          {{ t('update.downloading', { percent: Math.round(updateStore.progress?.percent ?? 0) }) }}
        </span>
        <div class="progress-track">
          <div
            class="progress-fill"
            :style="{ width: `${updateStore.progress?.percent ?? 0}%` }"
          ></div>
        </div>
      </template>

      <!-- Downloaded / ready to install state -->
      <template v-else-if="updateStore.status === 'downloaded'">
        <span class="update-text">
          {{ t('update.readyToInstall', { version: updateStore.availableUpdate?.version ?? '' }) }}
        </span>
        <mdui-button
          variant="filled"
          class="update-action-btn"
          @click="updateStore.installUpdate()"
        >
          <mdui-icon slot="icon" name="restart-alt"></mdui-icon>
          {{ t('update.restartAndInstall') }}
        </mdui-button>
      </template>

      <!-- Dismiss button (hidden during active download) -->
      <mdui-button-icon
        v-if="updateStore.status !== 'downloading'"
        class="dismiss-btn"
        @click="updateStore.dismiss()"
      >
        <mdui-icon name="close"></mdui-icon>
      </mdui-button-icon>
    </div>
  </Transition>
</template>

<style scoped>
.update-notification-bar {
  position: fixed;
  bottom: 32px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 9000;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 16px;
  background: var(--mdui-color-surface-container-high);
  border-radius: 12px;
  box-shadow: var(--mdui-elevation-level3);
  min-width: 320px;
  max-width: 560px;
}

.update-icon {
  color: var(--mdui-color-primary);
  flex-shrink: 0;
}

.update-text {
  flex: 1;
  font-size: 14px;
  color: var(--mdui-color-on-surface);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.update-action-btn {
  flex-shrink: 0;
}

.progress-track {
  flex: 1;
  height: 4px;
  background: var(--mdui-color-surface-variant);
  border-radius: 2px;
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  background: var(--mdui-color-primary);
  border-radius: 2px;
  transition: width 0.3s ease;
}

.dismiss-btn {
  flex-shrink: 0;
}

/* Transition animations */
.update-bar-enter-active,
.update-bar-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.update-bar-enter-from,
.update-bar-leave-to {
  opacity: 0;
  transform: translateX(-50%) translateY(8px);
}
</style>
