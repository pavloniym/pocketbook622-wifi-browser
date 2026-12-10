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
    <button
      type="button"
      class="secondary catalog-book-save"
      :aria-label="`Сохранить «${book.title}»`"
      @click="emit('save')"
    >Сохранить</button>
  </article>
</template>
