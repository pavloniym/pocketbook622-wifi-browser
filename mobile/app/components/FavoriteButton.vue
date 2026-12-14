<script setup lang="ts">
import type { Favorite } from '~/composables/useFavorites'

const props = defineProps<{ entry: Favorite, label?: boolean }>()
const { isFavorite, toggle } = useFavorites()
const saved = computed(() => isFavorite(props.entry))
const name = computed(() => props.entry.kind === 'book' ? props.entry.item.title : props.entry.item.name)
</script>

<template>
  <button type="button" class="favorite-button" :aria-pressed="saved"
    :aria-label="`${saved ? 'Убрать из избранного' : 'Добавить в избранное'} «${name}»`" @click="toggle(entry)">
    <svg viewBox="0 0 24 24" width="22" height="22" :fill="saved ? 'currentColor' : 'none'" stroke="currentColor"
      stroke-width="1.8" stroke-linejoin="round" aria-hidden="true">
      <path d="m12 2 3.1 6.5 7.1 1-5.1 5 .9 7-6-3.3-6 3.3.9-7-5.1-5 7.1-1z" />
    </svg>
    <template v-if="label">{{ saved ? 'В избранном' : 'В избранное' }}</template>
  </button>
</template>
