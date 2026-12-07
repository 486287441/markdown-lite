<template>
  <div class="pref-sidebar">
    <h3 class="title">
      {{ t('preferences.title') }}
    </h3>
    <section class="category">
      <button
        v-for="c of getCategory()"
        :key="c.name"
        type="button"
        class="item"
        :class="{ active: c.label === currentCategory }"
        :aria-current="c.label === currentCategory ? 'page' : undefined"
        @click="handleCategoryItemClick(c)"
      >
        <component :is="c.icon" />
        <span>{{ c.name }}</span>
      </button>
    </section>
  </div>
</template>
<script setup lang="ts">
import { getCategory } from './config'
import { computed, onMounted, onUnmounted } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
const router = useRouter()
const route = useRoute()
const currentCategory = computed(() => String(route.name || 'general'))
const handleCategoryItemClick = (item: { path: string }): void => {
  void router.push({ path: item.path })
}
const onIpcCategoryChange = (_event: unknown, category: unknown): void => {
  if (typeof category !== 'string') return
  const target = getCategory().find(item => item.label === category)
  if (target) void router.push({ path: target.path })
}
onMounted(() => {
  window.electron.ipcRenderer.on('settings::change-tab', onIpcCategoryChange)
})
onUnmounted(() => {
  window.electron.ipcRenderer.removeAllListeners('settings::change-tab')
})
</script>

<style>
.pref-sidebar {
  -webkit-app-region: drag;
  width: var(--prefSideBarWidth);
  padding: 22px 12px;
  box-sizing: border-box;
  color: var(--editorColor);
}
.pref-sidebar .title { font-size: 22px; margin: 10px 0 25px; }
.pref-sidebar .category { display: grid; gap: 6px; -webkit-app-region: no-drag; }
.pref-sidebar .item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 10px;
  border: 0;
  border-radius: 9px;
  color: inherit;
  background: transparent;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.pref-sidebar .item svg { width: 16px; height: 16px; }
.pref-sidebar .item:hover,
.pref-sidebar .item.active { background: color-mix(in srgb, currentColor 8%, transparent); }
.pref-sidebar .item.active { font-weight: 600; }
</style>
