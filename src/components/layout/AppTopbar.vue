<script setup lang="ts">
import { Printer, Menu } from 'lucide-vue-next'
import { useTradeWorkspace } from '../../composables/useTradeWorkspace.ts'
import { titles } from '../../config/navigation.ts'
import { language, setLanguage, translate } from '../../i18n.ts'
import AppSelect from '../AppSelect.vue'

const { page, mobile, printReport } = useTradeWorkspace()
const mark = import.meta.env.BASE_URL + 'brand/web-mark.png'
const languages = [{ value: 'en', label: 'English' }, { value: 'zh', label: '简体中文' }]
function chooseLanguage(value: unknown) {
  if (value === 'en' || value === 'zh') setLanguage(value)
}
</script>

<template>
  <header class="topbar">
    <div class="topbar-context">
      <button
        class="mobile-menu icon-button"
        :aria-label="translate('打开导航')"
        aria-controls="site-navigation"
        :aria-expanded="mobile"
        @click="mobile = true"
      >
        <Menu :size="20" />
      </button>
      <img class="mobile-brand-mark" :src="mark" alt="" width="22" height="22" />
      <span>{{ translate(titles[page][0]) }}</span>
    </div>
    <div class="header-actions">
      <button
        class="icon-button"
        :title="translate('打印 / 保存 PDF')"
        :aria-label="translate('打印 / 保存 PDF')"
        @click="printReport"
      >
        <Printer :size="17" />
      </button>
      <AppSelect class="language-picker" :aria-label="translate('语言')" :model-value="language" :options="languages" @update:model-value="chooseLanguage" />
    </div>
  </header>
</template>
