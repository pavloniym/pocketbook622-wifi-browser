<script setup lang="ts">
import type { Book } from '~/lib/pocket'

const props = defineProps<{ book: Book }>()
const emit = defineEmits<{ open: []; save: [] }>()

const coverUnavailable = ref(false)
const tone = computed(() => Number(props.book.id.slice(-2)) % 4)
watch(() => props.book.cover, () => { coverUnavailable.value = false })
</script>

<template>
  <article class="catalog-book-card">
    <button
      type="button"
      class="catalog-book-cover"
      :data-tone="tone"
      :aria-label="`Открыть «${book.title}»`"
      @click="emit('open')"
    >
      <img
        v-if="book.cover && !coverUnavailable"
        :src="book.cover"
        alt=""
        loading="lazy"
        decoding="async"
        referrerpolicy="no-referrer"
        @error="coverUnavailable = true"
      >
      <span v-else class="catalog-cover-art" aria-hidden="true"><i /><i /><i /></span>
    </button>
    <div class="catalog-book-copy">
      <h3>
        <button type="button" class="catalog-book-title" @click="emit('open')">{{ book.title }}</button>
      </h3>
      <p v-if="book.authors.length" class="catalog-book-authors">{{ book.authors.join(', ') }}</p>
      <p v-if="book.series" class="catalog-book-series">
        {{ book.series }}<template v-if="book.seriesNumber"> · № {{ book.seriesNumber }}</template>
      </p>
    </div>
    <div class="catalog-book-actions">
      <FavoriteButton :entry="{ kind: 'book', item: book }" />
      <button type="button" class="secondary catalog-book-save" :aria-label="`Сохранить «${book.title}» на PocketBook`" @click="emit('save')">
        <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8"
          stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" />
        </svg>
      </button>
    </div>
  </article>
</template>
