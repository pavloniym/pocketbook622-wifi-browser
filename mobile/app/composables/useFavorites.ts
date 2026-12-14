import type { CatalogAuthor, CatalogSeries } from '~/lib/flibusta'
import type { Book } from '~/lib/pocket'

export type Favorite =
  | { kind: 'author', item: CatalogAuthor }
  | { kind: 'series', item: CatalogSeries, authors?: string }
  | { kind: 'book', item: Book }

const storageKey = 'catalogFavorites'

function readFavorites(): Favorite[] {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || '[]')
    if (!Array.isArray(saved)) return []
    return saved.filter((entry) => {
      const { kind, item } = entry || {}
      if (typeof item?.id !== 'string' || !/^\d+$/.test(item.id)) return false
      try {
        if (new URL(item.catalog).protocol !== 'https:') return false
      } catch {
        return false
      }
      return kind === 'book'
        ? typeof item.title === 'string' && Array.isArray(item.authors)
        : (kind === 'author' || kind === 'series') && typeof item.name === 'string'
    })
  } catch {
    return []
  }
}

function bookmark(entry: Favorite): Favorite {
  if (entry.kind === 'series') return entry
  if (entry.kind === 'author') {
    const { id, name, catalog, details } = entry.item
    return { kind: 'author', item: { id, name, catalog, details: details?.slice(0, 160) } }
  }

  // Download links can expire. Refresh them when the book is opened.
  const { id, title, catalog, authors, authorRefs, series, seriesRef, seriesNumber } = entry.item
  return { kind: 'book', item: { id, title, catalog, authors, authorRefs, series, seriesRef, seriesNumber, sources: {} } }
}

export function useFavorites() {
  const favorites = useState<Favorite[]>(storageKey, readFavorites)
  const category = useState<Favorite['kind']>('favoriteCategory', () => favorites.value[0]?.kind || 'author')
  const favoriteError = useState('favoriteError', () => '')

  function indexOf(entry: Favorite) {
    return favorites.value.findIndex(saved => saved.kind === entry.kind && saved.item.id === entry.item.id)
  }

  function toggle(entry: Favorite) {
    const index = indexOf(entry)
    const next = [...favorites.value]
    if (index < 0) next.unshift(bookmark(entry))
    else next.splice(index, 1)

    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
      favorites.value = next
      if (index < 0) category.value = entry.kind
      favoriteError.value = ''
    } catch {
      favoriteError.value = 'Не удалось сохранить изменения в избранном. Проверь свободное место на устройстве.'
    }
  }

  return { favorites, category, favoriteError, isFavorite: (entry: Favorite) => indexOf(entry) >= 0, toggle }
}
