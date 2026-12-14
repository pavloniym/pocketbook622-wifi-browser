<script setup lang="ts">
import type { CatalogAuthor } from '~/lib/flibusta'

const props = defineProps<{ author: CatalogAuthor }>()
const emit = defineEmits<{ open: [] }>()

const portraitUnavailable = ref(false)
watch(() => props.author.portrait, () => { portraitUnavailable.value = false })

const initials = computed(() => props.author.name.trim().split(/\s+/).slice(0, 2)
  .map(word => Array.from(word)[0] || '').join('').toLocaleUpperCase('ru'))
</script>

<template>
  <article class="catalog-author-card">
    <button type="button" class="catalog-author-open" :aria-label="`Открыть автора ${author.name}`" @click="emit('open')">
      <span class="catalog-author-avatar" aria-hidden="true">
        <img v-if="author.portrait && !portraitUnavailable" :src="author.portrait" alt="" loading="lazy"
          referrerpolicy="no-referrer" @error="portraitUnavailable = true">
        <template v-else>{{ initials }}</template>
      </span>
      <span class="catalog-author-copy">
        <strong>{{ author.name }}</strong>
        <small v-if="author.details">{{ author.details }}</small>
      </span>
    </button>
    <FavoriteButton :entry="{ kind: 'author', item: author }" />
  </article>
</template>
