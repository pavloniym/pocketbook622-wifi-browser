<script setup lang="ts">
import type { Favorite } from '~/composables/useFavorites'

const emit = defineEmits<{ open: [entry: Favorite] }>()
const { favorites, category } = useFavorites()
const categories = { author: 'Авторы', series: 'Циклы', book: 'Книги' }
const entries = computed(() => favorites.value.filter(entry => entry.kind === category.value))

function metadata(entry: Favorite) {
  if (entry.kind === 'book') return [entry.item.authors.join(', '), entry.item.series].filter(Boolean).join(' · ')
  if (entry.kind === 'series') return entry.authors
  return entry.item.details
}

function subtitle(entry: Favorite) {
  return metadata(entry) || new URL(entry.item.catalog).hostname
}
</script>

<template>
  <section>
    <h1>Избранное</h1>
    <div class="result-tabs favorite-tabs" role="group" aria-label="Разделы избранного">
      <button v-for="(label, kind) in categories" :key="kind" type="button" :aria-pressed="category === kind" @click="category = kind">
        {{ label }} · {{ favorites.filter(entry => entry.kind === kind).length }}
      </button>
    </div>
    <p v-if="!entries.length" class="notice">Здесь пока пусто. Нажми на звезду в поиске, чтобы добавить в избранное.</p>
    <article v-for="entry in entries" :key="entry.item.id" class="catalog-author-card">
      <button class="catalog-author-copy" type="button" @click="emit('open', entry)">
        <strong>{{ entry.kind === 'book' ? entry.item.title : entry.item.name }}</strong>
        <small>{{ subtitle(entry) }}</small>
      </button>
      <FavoriteButton :entry="entry" />
    </article>
  </section>
</template>
