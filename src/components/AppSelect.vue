<script setup lang="ts">
import { translate } from '../i18n.ts'

import { computed, nextTick, onMounted, onUnmounted, ref, useId, watch } from 'vue'
import { Check, ChevronDown, Search } from 'lucide-vue-next'

export interface SelectOption {
  value: string | number
  label: string
  detail?: string
  disabled?: boolean
}

const props = withDefaults(
  defineProps<{
    modelValue: string | number | Array<string | number>
    options: SelectOption[]
    multiple?: boolean
    placeholder?: string
    label?: string
    ariaLabel?: string
    disabled?: boolean
    /** 多选时最多直接展示的标签数，超出显示「已选 N 项」 */
    maxTags?: number
    /** 按名称和详情检索，多选时可以全选当前结果。 */
    searchable?: boolean
    searchPlaceholder?: string
    emptyText?: string
  }>(),
  {
    multiple: false,
    placeholder: '请选择',
    label: '',
    disabled: false,
    maxTags: 2,
    searchable: false,
    searchPlaceholder: '输入关键字检索',
    emptyText: '没有匹配项',
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: string | number | Array<string | number>]
}>()

const open = ref(false)
const query = ref('')
const root = ref<HTMLElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)
const panelEl = ref<HTMLElement | null>(null)
const searchEl = ref<HTMLInputElement | null>(null)
const dropUp = ref(false)
const id = useId()
const currentOption = computed(() => props.options.find((item) => item.value === props.modelValue))

const selectedValues = computed(() =>
  Array.isArray(props.modelValue) ? props.modelValue : [props.modelValue],
)

const filteredOptions = computed(() => {
  if (!props.searchable) return props.options
  const keyword = query.value.trim().toLowerCase()
  if (!keyword) return props.options
  return props.options.filter((option) =>
    `${option.label} ${option.detail ?? ''}`.toLowerCase().includes(keyword),
  )
})

const allFilteredSelected = computed(
  () =>
    filteredOptions.value.length > 0 &&
    filteredOptions.value.every((option) =>
      selectedValues.value.includes(option.value),
    ),
)

const displayText = computed(() => {
  if (props.multiple) {
    const selected = props.options.filter((o) =>
      selectedValues.value.includes(o.value),
    )
    if (!selected.length) return translate(props.placeholder)
    if (selected.length <= props.maxTags)
      return selected.map((o) => o.label).join(translate('、'))
    return translate('已选 {count} 项', { count: selected.length })
  }
  return currentOption.value?.label ?? translate(props.placeholder)
})

function updatePlacement() {
  const el = root.value
  const panel = panelEl.value
  if (!el || !panel) return
  const rect = el.getBoundingClientRect()
  const boundary = el.closest<HTMLElement>('[data-select-boundary]')
  const boundaryTop = boundary ? boundary.getBoundingClientRect().top + boundary.clientTop : 0
  const visibleTop = Math.max(0, boundaryTop)
  const visibleBottom = Math.min(window.innerHeight, boundaryTop + (boundary?.clientHeight ?? window.innerHeight))
  const spaceBelow = visibleBottom - rect.bottom - 8
  const spaceAbove = rect.top - visibleTop - 8
  const menuHeight = boundary ? panel.scrollHeight + panel.offsetHeight - panel.clientHeight : 200
  dropUp.value = spaceBelow < menuHeight && spaceAbove > spaceBelow
  if (boundary) {
    const available = Math.max(0, Math.floor(dropUp.value ? spaceAbove : spaceBelow))
    panel.style.setProperty('--select-available-height', `${available}px`)
  }
}

watch(open, async (value) => {
  if (!value) { query.value = ''; return }
  await nextTick()
  if (!open.value) return
  updatePlacement()
  if (props.searchable) searchEl.value?.focus({ preventScroll: true })
})
watch(() => props.disabled, (disabled) => { if (disabled) close() })

function toggle() {
  if (props.disabled) return
  open.value = !open.value
}

function close() {
  open.value = false
}

function closeAndFocus() {
  close()
  trigger.value?.focus({ preventScroll: true })
}

function onOutside(event: MouseEvent) {
  const target = event.target
  if (!(target instanceof Node)) return
  if (root.value?.contains(target)) return
  close()
}

function selectOne(option: SelectOption) {
  if (option.disabled) return
  emit('update:modelValue', option.value)
  closeAndFocus()
}

function toggleMulti(option: SelectOption) {
  if (option.disabled || !Array.isArray(props.modelValue)) return
  const next = props.modelValue.includes(option.value)
    ? props.modelValue.filter((v) => v !== option.value)
    : [...props.modelValue, option.value]
  emit('update:modelValue', next)
}

function toggleAllFiltered() {
  if (!Array.isArray(props.modelValue)) return
  const values = filteredOptions.value
    .filter((option) => !option.disabled)
    .map((option) => option.value)
  if (allFilteredSelected.value) {
    emit(
      'update:modelValue',
      props.modelValue.filter((value) => !values.includes(value)),
    )
    return
  }
  emit('update:modelValue', [...new Set([...props.modelValue, ...values])])
}

async function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && open.value) {
    event.stopPropagation()
    closeAndFocus()
    return
  }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  if (props.disabled) return
  event.preventDefault()
  if (!open.value) {
    open.value = true
    await nextTick()
    if (props.searchable) return
  }
  const options = Array.from(panelEl.value?.querySelectorAll<HTMLElement>(
    'button[role="option"]:not(:disabled), input[type="checkbox"]:not(:disabled)',
  ) ?? [])
  const index = options.findIndex((option) => option === document.activeElement)
  const next = event.key === 'ArrowDown'
    ? Math.min(index + 1, options.length - 1)
    : index < 0 ? options.length - 1 : Math.max(0, index - 1)
  options[next]?.focus()
}

function onFocusOut(event: FocusEvent) {
  const next = event.relatedTarget
  if (next instanceof Node && root.value?.contains(next)) return
  if (!next) return
  close()
}

function onViewportChange() {
  if (open.value) updatePlacement()
}

onMounted(() => {
  document.addEventListener('mousedown', onOutside)
  window.addEventListener('resize', onViewportChange)
  window.addEventListener('scroll', onViewportChange, true)
})
onUnmounted(() => {
  document.removeEventListener('mousedown', onOutside)
  window.removeEventListener('resize', onViewportChange)
  window.removeEventListener('scroll', onViewportChange, true)
})
</script>

<template>
  <div
    ref="root"
    class="app-select"
    :class="{ open, disabled, searchable, 'drop-up': dropUp }"
    @focusout="onFocusOut"
    @keydown="onKeydown"
  >
    <label v-if="label" class="app-select-label">{{ label }}</label>
    <button
      ref="trigger"
      type="button"
      class="app-select-trigger"
      :disabled="disabled"
      :aria-expanded="open"
      :aria-controls="id"
      :aria-haspopup="multiple ? undefined : 'listbox'"
      :aria-label="ariaLabel || label ? `${ariaLabel || label} · ${displayText}` : undefined"
      @click="toggle"
    >
      <span class="select-text" :class="{ placeholder: displayText === translate(placeholder) }">
        <span>{{ displayText }}</span>
        <small v-if="currentOption?.detail">{{ currentOption.detail }}</small>
      </span>
      <ChevronDown :size="14" class="app-select-chevron" />
    </button>
    <div
      v-show="open"
      ref="panelEl"
      :id="id"
      class="app-select-panel"
      :class="{ open, 'comment-picker-panel': searchable && multiple }"
    >
      <template v-if="multiple && searchable">
        <div class="comment-picker-head">
          <div class="comment-picker-search">
            <input
              ref="searchEl"
              v-model="query"
              class="control-input"
              type="search"
              :placeholder="translate(searchPlaceholder)"
              :aria-label="translate(searchPlaceholder)"
            />
          </div>
          <div class="comment-picker-actions">
            <button
              type="button"
              class="comment-picker-select-all"
              :disabled="!filteredOptions.length"
              @click="toggleAllFiltered"
            >
              {{ allFilteredSelected ? translate('取消全选') : translate('全选当前结果') }}
            </button>
            <span class="subtle">{{ translate('{count} 项', { count: filteredOptions.length }) }}</span>
          </div>
        </div>
        <div class="comment-picker-options">
          <label
            v-for="option in filteredOptions"
            :key="String(option.value)"
            class="app-select-option"
            :class="{
              disabled: option.disabled,
              active: selectedValues.includes(option.value),
            }"
          >
            <input
              type="checkbox"
              :checked="selectedValues.includes(option.value)"
              :disabled="option.disabled"
              @change="toggleMulti(option)"
            />
            <span class="comment-picker-text">{{ option.label }}</span>
          </label>
          <p v-if="!filteredOptions.length" class="comment-picker-empty">
            {{ query.trim() ? translate(emptyText) : translate('暂无选项') }}
          </p>
        </div>
        <div class="comment-picker-foot">
          <button type="button" class="app-select-done" @click="closeAndFocus">
            {{ translate('完成') }}
          </button>
        </div>
      </template>
      <template v-else-if="multiple">
        <label
          v-for="option in options"
          :key="String(option.value)"
          class="app-select-option"
          :class="{
            disabled: option.disabled,
            active: selectedValues.includes(option.value),
          }"
        >
          <input
            type="checkbox"
            :checked="selectedValues.includes(option.value)"
            :disabled="option.disabled"
            @change="toggleMulti(option)"
          />
          <span>{{ option.label }}</span>
        </label>
        <button type="button" class="app-select-done" @click="closeAndFocus">
          {{ translate('完成') }}
        </button>
      </template>
      <template v-else>
        <div v-if="searchable" class="single-select-search">
          <Search :size="15" />
          <input ref="searchEl" v-model="query" type="search" :placeholder="translate(searchPlaceholder)" :aria-label="translate(searchPlaceholder)" />
        </div>
        <div role="listbox" :aria-label="label || ariaLabel || translate(placeholder)">
          <button
          v-for="option in filteredOptions"
          :key="String(option.value)"
          type="button"
          class="app-select-option single"
          :class="{
            active: modelValue === option.value,
            disabled: option.disabled,
          }"
          :disabled="option.disabled"
          role="option"
          :aria-selected="modelValue === option.value"
          @click="selectOne(option)"
        >
            <span class="select-text">
              <span>{{ option.label }}</span>
              <small v-if="option.detail">{{ option.detail }}</small>
            </span>
            <Check v-if="option.value === modelValue" :size="15" />
          </button>
        </div>
        <p v-if="!filteredOptions.length" class="comment-picker-empty">{{ translate(emptyText) }}</p>
      </template>
    </div>
  </div>
</template>
