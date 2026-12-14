<script setup lang="ts">
import { Capacitor } from '@capacitor/core'
import {
  catalogDefaults, catalogEndpoints, errorCode, errorMessage, fileName, formats, network, readerData, readerOrigin,
  safeName, searchCatalog,
} from '~/lib/pocket'
import type { Book, Format, ReaderEntry, Volume } from '~/lib/pocket'

import { loadAuthor, loadBookDetails, loadSeries, searchAuthors, searchHtml } from '~/lib/flibusta'
import type { CatalogAuthor, CatalogSeries } from '~/lib/flibusta'
import type { Favorite } from '~/composables/useFavorites'

const { favoriteError } = useFavorites()
const tabs = ['search', 'favorites', 'files', 'settings'] as const
const tab = ref<typeof tabs[number]>('search')
const native = ref(false)
const address = ref('')
const catalogs = ref(catalogDefaults.join('\n'))
const reader = ref('')
const volumes = ref<Volume[]>([])
const connecting = ref(false)
const connectionError = ref('')
const settingsMessage = ref('')
const settingsError = ref(false)
const query = ref('')
const currentQuery = ref('')
type Results<T> = { items: T[], address: string, page: number, hasNext: boolean, loading: boolean, error: string }
function resultsState<T>(): Results<T> {
  return { items: [], address: '', page: 0, hasNext: false, loading: false, error: '' }
}

const books = reactive(resultsState<Book>())
const authors = reactive(resultsState<CatalogAuthor>())
const resultMode = ref<'books' | 'authors'>('books')
const tryingHtml = ref(false)
const searching = computed(() => tryingHtml.value || books.loading || authors.loading)
let htmlAddress = ''
const htmlPages = new Map<number, Promise<Awaited<ReturnType<typeof searchHtml>>>>()
const searched = ref(false)

type Profile = {
  kind: 'author' | 'series'
  item: CatalogAuthor | CatalogSeries
  books: Book[]
  biography?: string
  portrait?: string
  page: number
  hasNext: boolean
  loading: boolean
  error: string
  seriesFilter: string
}
type BookDetails = Awaited<ReturnType<typeof loadBookDetails>>
type Detail = { kind: 'book', book: Book, details?: BookDetails, loading: boolean, error: string }
const screens = ref<Array<Profile | Detail>>([])
const fromFavorites = ref(false)
const activeScreen = computed(() => screens.value.at(-1))
const activeProfile = computed(() => {
  const screen = activeScreen.value
  return screen && screen.kind !== 'book' ? screen : undefined
})
const activeBook = computed(() => activeScreen.value?.kind === 'book' ? activeScreen.value : undefined)
const profileFavorite = computed<Favorite | undefined>(() => {
  const profile = activeProfile.value
  if (!profile) return
  if (profile.kind === 'author') return { kind: 'author', item: profile.item }
  return { kind: 'series', item: profile.item, authors: profile.books[0]?.authors.join(', ') }
})
const profileSeries = computed(() => {
  const values = activeProfile.value?.books || []
  return [...new Map(values.flatMap(book => book.seriesRef ? [[book.seriesRef.id, book.seriesRef] as const] : [])).values()]
})
const profileBooks = computed(() => {
  const profile = activeProfile.value
  if (!profile) return []
  return profile.seriesFilter
    ? profile.books.filter(book => book.seriesRef?.id === profile.seriesFilter)
    : profile.books
})

const selected = ref<Book>()
const destinationVolume = ref('')
const preferredVolume = ref('')
const destinationPath = ref('')
const destinationName = ref('')
const format = ref<Format>('fb2')
const sending = ref(false)
const transferMessage = ref('')
const transferError = ref(false)
const choosingFolder = ref(false)
const pickerPath = ref('')
const folders = ref<ReaderEntry[]>([])
const folderLoading = ref(false)
const folderError = ref('')
let folderRequest = 0

const availableFormats = computed(() => {
  const sources = selected.value?.sources || {}
  const known = (Object.keys(formats) as Format[]).filter(key => sources[key])
  return known.length ? known : Object.keys(formats) as Format[]
})

onMounted(() => {
  native.value = Capacitor.getPlatform() === 'android'
  address.value = localStorage.getItem('readerAddress') || ''
  preferredVolume.value = localStorage.getItem('lastBookVolume') || ''
  catalogs.value = localStorage.getItem('catalogAddresses') || catalogDefaults.join('\n')
  if (address.value && native.value) void connect()
})

async function connect() {
  if (connecting.value || !native.value) return
  connecting.value = true
  connectionError.value = ''
  reader.value = ''
  volumes.value = []
  try {
    const origin = readerOrigin(address.value)
    const available = await readerData<Volume[]>(origin, 'volumes')
    if (!Array.isArray(available) || !available.length) throw new Error('Ридер не вернул список накопителей.')
    reader.value = origin
    address.value = origin
    volumes.value = available
    localStorage.setItem('readerAddress', origin)
  } catch (error) {
    connectionError.value = errorMessage(error, 'Не удалось подключиться к PocketBook. Проверь Wi-Fi и адрес на экране ридера.')
  } finally {
    connecting.value = false
  }
}

function saveCatalogs() {
  settingsMessage.value = ''
  settingsError.value = false
  try {
    catalogEndpoints(catalogs.value)
    const value = catalogs.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean).join('\n')
    catalogs.value = value
    localStorage.setItem('catalogAddresses', value)
    settingsMessage.value = 'Адреса сохранены.'
  } catch (error) {
    settingsError.value = true
    settingsMessage.value = errorMessage(error)
  }
}

function unique<T extends { id: string }>(existing: T[], incoming: T[]) {
  const ids = new Set(existing.map(item => item.id))
  return [...existing, ...incoming.filter((item) => {
    if (ids.has(item.id)) return false
    ids.add(item.id)
    return true
  })]
}

async function loadResults<T extends { id: string }>(
  state: Results<T>,
  lookup: (address: string, query: string, page: number) => Promise<{ items: T[], hasNext: boolean }>,
  more = false,
) {
  if (state.loading) return
  state.loading = true
  state.error = ''
  const page = more ? state.page + 1 : 0
  try {
    const endpoints = more ? [state.address] : catalogEndpoints(catalogs.value)
    const failures: string[] = []
    for (const endpoint of endpoints) {
      try {
        const response = await lookup(endpoint, currentQuery.value, page)
        state.items = unique(state.items, response.items)
        state.address = endpoint
        state.page = page
        state.hasNext = response.hasNext && page < 999
        return
      } catch (error) {
        failures.push(`${new URL(endpoint).hostname} · ${errorMessage(error)}`)
      }
    }
    state.error = failures.join('\n')
  } catch (error) {
    state.error = errorMessage(error)
  } finally {
    state.loading = false
  }
}

function htmlPage(address: string, page: number) {
  const cached = htmlPages.get(page)
  if (cached) return cached
  const pending = searchHtml(address, currentQuery.value, page).catch((error) => {
    if (htmlPages.get(page) === pending) htmlPages.delete(page)
    throw error
  })
  htmlPages.set(page, pending)
  if (htmlPages.size > 8) htmlPages.delete(htmlPages.keys().next().value!)
  return pending
}

function loadBooks(more = false) {
  return loadResults(books, async (...args) => {
    if (htmlAddress) {
      const response = await htmlPage(htmlAddress, args[2])
      return { items: response.books, hasNext: response.hasMoreBooks }
    }
    const response = await searchCatalog(...args)
    return { items: response.books, hasNext: response.hasNext }
  }, more)
}

function loadAuthors(more = false) {
  return loadResults(authors, async (...args) => {
    if (htmlAddress) {
      const response = await htmlPage(htmlAddress, args[2])
      return { items: response.authors, hasNext: response.hasMoreAuthors }
    }
    const response = await searchAuthors(...args)
    return { items: response.authors, hasNext: response.hasNext }
  }, more)
}

async function search() {
  const term = query.value.trim()
  if (searching.value || !native.value || !term) return
  currentQuery.value = term
  searched.value = true
  Object.assign(books, resultsState<Book>())
  Object.assign(authors, resultsState<CatalogAuthor>())
  htmlAddress = ''
  htmlPages.clear()
  tryingHtml.value = true
  try {
    for (const address of catalogEndpoints(catalogs.value)) {
      try {
        const result = await htmlPage(address, 0)
        htmlAddress = address
        Object.assign(books, { items: result.books, address, hasNext: result.hasMoreBooks })
        Object.assign(authors, { items: result.authors, address, hasNext: result.hasMoreAuthors })
        break
      } catch {
        continue
      }
    }
    if (!htmlAddress) await Promise.all([loadBooks(), loadAuthors()])
    if (!books.items.length && authors.items.length) resultMode.value = 'authors'
  } catch (error) {
    books.error = authors.error = errorMessage(error)
  } finally {
    tryingHtml.value = false
  }
}

async function loadProfile(profile: Profile, page: number) {
  if (profile.loading) return
  profile.loading = true
  profile.error = ''
  try {
    const addresses = page === 0
      ? [...new Set([profile.item.catalog, ...catalogEndpoints(catalogs.value)])]
      : [profile.item.catalog]
    const failures: string[] = []
    for (const address of addresses) {
      const item = { ...profile.item, catalog: address }
      try {
        if (profile.kind === 'author') {
          const result = await loadAuthor(item, page)
          profile.books = unique(profile.books, result.books)
          profile.hasNext = result.hasNext
          profile.biography ||= result.biography
          profile.portrait ||= result.portrait
        } else {
          const result = await loadSeries(item, page)
          profile.books = unique(profile.books, result.books)
          profile.hasNext = result.hasNext
        }
        profile.item = item
        profile.page = page
        return
      } catch (error) {
        failures.push(`${new URL(address).hostname} · ${errorMessage(error)}`)
      }
    }
    profile.error = failures.join('\n')
  } catch (error) {
    profile.error = errorMessage(error)
  } finally {
    profile.loading = false
  }
}

function showProfile(kind: Profile['kind'], item: Profile['item']) {
  const profile = reactive<Profile>({
    kind, item, books: [], page: 0, hasNext: false, loading: false, error: '', seriesFilter: '',
  })
  screens.value.push(profile)
  window.scrollTo(0, 0)
  void loadProfile(profile, 0)
}

async function loadDetails(detail: Detail) {
  if (detail.loading) return
  detail.loading = true
  detail.error = ''
  const book = detail.book
  try {
    const addresses = [...new Set([book.catalog, ...catalogEndpoints(catalogs.value)])]
    for (const address of addresses) {
      try {
        const details = await loadBookDetails({ ...book, catalog: address })
        if (address !== book.catalog && details.title !== book.title) continue
        if (!detail.details) detail.details = details
        else if (details.comments.length) {
          detail.details = { ...details, description: details.description || detail.details.description }
        }
        detail.book = {
          ...detail.book,
          cover: detail.book.cover || details.cover,
          genres: detail.book.genres?.length ? detail.book.genres : details.genres,
          series: detail.book.series || details.series?.name || '',
          seriesRef: detail.book.seriesRef || details.series,
          sources: { ...details.sources, ...detail.book.sources },
        }
        if (detail.details.comments.length) break
      } catch (error) {
        detail.error ||= errorMessage(error)
      }
    }
    if (detail.details) detail.error = ''
  } catch (error) {
    detail.error ||= errorMessage(error)
  } finally {
    detail.loading = false
  }
}

function showBook(book: Book) {
  const detail = reactive<Detail>({ kind: 'book', book, loading: false, error: '' })
  screens.value.push(detail)
  window.scrollTo(0, 0)
  void loadDetails(detail)
}

function showSearch() {
  if (tab.value === 'search' || (tab.value === 'favorites' && fromFavorites.value)) {
    screens.value = []
    fromFavorites.value = false
  }
  tab.value = 'search'
}

function openFavorite(entry: Favorite) {
  screens.value = []
  fromFavorites.value = true
  tab.value = 'search'
  if (entry.kind === 'book') showBook(entry.item)
  else showProfile(entry.kind, entry.item)
}

function back() {
  screens.value.pop()
  if (!screens.value.length && fromFavorites.value) {
    tab.value = 'favorites'
    fromFavorites.value = false
  }
  window.scrollTo(0, 0)
}

function choose(book: Book) {
  if (!reader.value) {
    tab.value = 'settings'
    return
  }
  selected.value = book
  format.value = availableFormats.value[0] || 'fb2'
  destinationVolume.value = volumes.value.some(volume => volume.id === preferredVolume.value)
    ? preferredVolume.value
    : volumes.value[0]?.id || ''
  const author = safeName(book.authors[0] || '')
  destinationPath.value = author ? [author, safeName(book.series)].filter(Boolean).join('/') : ''
  destinationName.value = fileName(book.title, format.value, 60)
  transferMessage.value = ''
  transferError.value = false
  choosingFolder.value = false
}

watch(format, (value, previous) => {
  if (!selected.value || value === previous) return
  destinationName.value = fileName(destinationName.value || selected.value.title, value)
})

async function listFolders(path: string) {
  const request = ++folderRequest
  pickerPath.value = path
  folderLoading.value = true
  folders.value = []
  folderError.value = ''
  try {
    const entries = await readerData<ReaderEntry[]>(reader.value, 'files', {
      volume: destinationVolume.value, path,
    })
    if (request === folderRequest) {
      folders.value = entries.filter(entry => entry.directory).sort((a, b) => a.name.localeCompare(b.name, 'ru'))
    }
  } catch (error) {
    if (request === folderRequest) folderError.value = errorMessage(error)
  } finally {
    if (request === folderRequest) folderLoading.value = false
  }
}

watch(destinationVolume, () => {
  if (choosingFolder.value) void listFolders('')
})

async function send() {
  const book = selected.value
  if (!book || sending.value || !reader.value) return
  const name = fileName(destinationName.value, format.value)
  if (new TextEncoder().encode(name).length > 255) {
    transferError.value = true
    transferMessage.value = 'Сократи имя файла. Вместе с расширением оно должно занимать не больше 255 байт.'
    return
  }
  const path = destinationPath.value.trim().replace(/^\/+|\/+$/g, '')
  if (path && path.split('/').some(part => !part || part.startsWith('.') || /[\\:*?"<>|\x00-\x1f]|[. ]$/.test(part)
    || new TextEncoder().encode(part).length > 255)) {
    transferError.value = true
    transferMessage.value = 'Проверь путь. Используй допустимые имена папок, разделённые косой чертой.'
    return
  }
  destinationName.value = name
  sending.value = true
  choosingFolder.value = false
  transferError.value = false
  transferMessage.value = 'Ищем файл и отправляем его на PocketBook…'
  try {
    const sendFile = (url: string) => network.transfer({
      url, reader: reader.value, volume: destinationVolume.value, path, name, format: format.value,
    })
    let lastFailure: unknown
    const original = book.sources[format.value]
    const candidates = original ? [original] : []
    const endpoints = [...new Set([book.catalog, ...catalogEndpoints(catalogs.value)])]
      .filter(endpoint => (!original || endpoint !== book.catalog) && new URL(endpoint).hostname !== 'flisland.net')
    for (let index = 0; index < candidates.length + endpoints.length; index++) {
      let source: string | undefined
      if (index < candidates.length) source = candidates[index]
      else {
        const endpoint = endpoints[index - candidates.length]!
        try {
          const detail = await loadBookDetails({ ...book, catalog: endpoint }, 6500).catch(() => undefined)
          if (detail?.title === book.title) source = detail.sources[format.value]
          if (!source) {
            const { books } = await searchCatalog(endpoint, book.title, 0)
            source = books.find(item => item.id === book.id && item.title === book.title)?.sources[format.value]
          }
        } catch (error) {
          lastFailure = error
          continue
        }
      }
      if (!source || (index >= candidates.length && candidates.includes(source))) continue
      try {
        await sendFile(source)
        preferredVolume.value = destinationVolume.value
        try { localStorage.setItem('lastBookVolume', preferredVolume.value) } catch { /* The file is already saved. */ }
        transferMessage.value = `Сохранено · ${[path, name].filter(Boolean).join(' / ')}`
        return
      } catch (error) {
        if (errorCode(error) === 'UPLOAD_FAILED') throw error
        lastFailure = error
      }
    }
    throw lastFailure || new Error('Книга в этом формате не найдена на доступных зеркалах.')
  } catch (error) {
    transferError.value = true
    transferMessage.value = errorCode(error) === 'UPLOAD_FAILED'
      ? `PocketBook не принял файл. ${errorMessage(error, 'Проверь место на накопителе и подключение.')}`
      : errorMessage(error, 'Не удалось скачать книгу с доступных зеркал.')
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <div class="shell">
    <header class="topbar">
      <div class="brand"><span class="brand-mark" aria-hidden="true">▯</span><strong>PocketBook</strong></div>
      <button class="connection" type="button" :class="{ online: reader }" @click="tab = 'settings'">
        <i />{{ reader ? 'Ридер подключён' : 'Подключить ридер' }}
      </button>
    </header>

    <nav class="tabs" aria-label="Разделы">
      <button type="button" :aria-current="tab === 'search' ? 'page' : undefined" @click="showSearch">Поиск<span> книг</span></button>
      <button type="button" :aria-current="tab === 'favorites' ? 'page' : undefined" @click="tab = 'favorites'">Избранное</button>
      <button type="button" :aria-current="tab === 'files' ? 'page' : undefined" @click="tab = 'files'">Файлы</button>
      <button type="button" :aria-current="tab === 'settings' ? 'page' : undefined" @click="tab = 'settings'">Настройки</button>
    </nav>

    <main>
      <p v-if="favoriteError" class="notice error" role="alert">{{ favoriteError }}</p>
      <div v-if="tab === 'search' && activeScreen" class="catalog-toolbar">
        <button type="button" class="catalog-back" @click="back">← {{ fromFavorites && screens.length === 1 ? 'Избранное' : 'Назад' }}</button>
        <FavoriteButton v-if="activeBook" :entry="{ kind: 'book', item: activeBook.book }" label />
        <FavoriteButton v-else-if="profileFavorite" :entry="profileFavorite" label />
      </div>
      <section v-if="tab === 'search' && activeBook" class="catalog-detail">
        <header class="catalog-profile">
          <img v-if="activeBook.book.cover" class="detail-cover" :src="activeBook.book.cover" alt="" referrerpolicy="no-referrer" @error="($event.target as HTMLImageElement).hidden = true">
          <div>
            <p class="catalog-eyebrow">Книга</p>
            <h1>{{ activeBook.book.title }}</h1>
            <p>{{ activeBook.book.authors.join(', ') }}</p>
            <div class="catalog-series">
              <button v-for="author in activeBook.book.authorRefs" :key="author.id" type="button" class="catalog-chip" @click="showProfile('author', author)">{{ author.name }}</button>
              <button v-if="activeBook.book.seriesRef" type="button" class="catalog-chip" @click="showProfile('series', activeBook.book.seriesRef)">{{ activeBook.book.seriesRef.name }}</button>
            </div>
          </div>
        </header>
        <div class="catalog-actions">
          <button type="button" class="primary" @click="choose(activeBook.book)">Сохранить на PocketBook</button>
          <a v-if="activeBook.details?.webpage" class="secondary" :href="activeBook.details.webpage" target="_blank" rel="noopener noreferrer">Открыть на сайте</a>
        </div>
        <div v-if="activeBook.book.genres?.length" class="catalog-series">
          <span v-for="genre in activeBook.book.genres" :key="genre" class="catalog-chip">{{ genre }}</span>
        </div>
        <section v-if="activeBook.details?.description || activeBook.book.description" class="card catalog-summary">
          <h2>О книге</h2>
          <p>{{ activeBook.details?.description || activeBook.book.description }}</p>
        </section>
        <section class="card catalog-comments">
          <h2>Комментарии</h2>
          <p v-if="activeBook.loading">Загружаем страницу книги…</p>
          <div v-else-if="activeBook.error" class="catalog-error">
            <p class="notice error" role="status">{{ activeBook.error }}</p>
            <button type="button" class="secondary" @click="loadDetails(activeBook)">Повторить</button>
          </div>
          <p v-else-if="!activeBook.details?.comments.length">На странице книги нет доступных комментариев.</p>
          <article v-for="(comment, index) in activeBook.details?.comments || []" :key="index" class="catalog-comment">
            <strong>{{ comment.author }}</strong>
            <small v-if="comment.date">{{ comment.date }}</small>
            <p>{{ comment.text }}</p>
          </article>
        </section>
      </section>

      <section v-else-if="tab === 'search' && activeProfile">
        <header class="catalog-profile">
          <img v-if="activeProfile.portrait" class="detail-cover" :src="activeProfile.portrait" alt="" referrerpolicy="no-referrer" @error="($event.target as HTMLImageElement).hidden = true">
          <div>
            <p class="catalog-eyebrow">{{ activeProfile.kind === 'author' ? 'Автор' : 'Книжная серия' }}</p>
            <h1>{{ activeProfile.item.name }}</h1>
            <p v-if="activeProfile.books.length">Загружено книг · {{ activeProfile.books.length }}</p>
          </div>
        </header>
        <section v-if="activeProfile.biography" class="card catalog-summary">
          <h2>Об авторе</h2>
          <p>{{ activeProfile.biography }}</p>
        </section>
        <section v-if="activeProfile.kind === 'author' && profileSeries.length" class="card catalog-summary">
          <h2>Серии среди загруженных книг</h2>
          <div class="catalog-series">
            <button v-for="series in profileSeries" :key="series.id" type="button" class="catalog-chip" @click="showProfile('series', series)">{{ series.name }}</button>
          </div>
        </section>
        <h2 class="section-heading">Книги</h2>
        <label v-if="profileSeries.length && activeProfile.kind === 'author'" class="filter-bar">Фильтр по серии
          <select v-model="activeProfile.seriesFilter"><option value="">Все книги</option><option v-for="series in profileSeries" :key="series.id" :value="series.id">{{ series.name }}</option></select>
        </label>
        <p v-if="activeProfile.error" class="notice error" role="status">{{ activeProfile.error }}</p>
        <p v-else-if="!profileBooks.length" class="notice" role="status">{{ activeProfile.loading ? 'Загружаем книги…' : 'Книги не найдены.' }}</p>
        <div v-if="profileBooks.length" class="catalog-results">
          <CatalogBookCard v-for="book in profileBooks" :key="book.id" :book="book" @open="showBook(book)" @save="choose(book)" />
        </div>
        <button v-if="activeProfile.hasNext || activeProfile.error" class="secondary more" type="button" :disabled="activeProfile.loading"
          @click="loadProfile(activeProfile, activeProfile.books.length ? activeProfile.page + 1 : 0)">
          {{ activeProfile.loading ? 'Загружаем…' : activeProfile.error ? 'Повторить' : 'Показать ещё' }}
        </button>
      </section>

      <section v-else-if="tab === 'search'">
        <header class="hero catalog-hero">
          <div><p class="catalog-eyebrow">Флибуста и зеркала</p><h1>Поиск книг и авторов</h1><p>Найди книгу, открой страницу автора и отправь файл на PocketBook.</p></div>
          <div class="book-art" aria-hidden="true"><i /><i /><i /></div>
        </header>
        <p v-if="!native" class="notice">Для доступа к каталогам открой Android-приложение.</p>
        <form class="search" @submit.prevent="search()">
          <label class="sr-only" for="query">Название книги или автор</label>
          <input id="query" v-model="query" type="search" maxlength="160" placeholder="Например, Капитанская дочка" required>
          <button class="primary" :disabled="searching || !native">{{ searching ? 'Ищем…' : 'Найти' }}</button>
        </form>
        <div v-if="searched" class="result-tabs" aria-label="Результаты поиска">
          <button type="button" :aria-pressed="resultMode === 'books'" @click="resultMode = 'books'">Книги · {{ books.items.length }}</button>
          <button type="button" :aria-pressed="resultMode === 'authors'" @click="resultMode = 'authors'">Авторы · {{ authors.items.length }}</button>
        </div>
        <template v-if="searched && resultMode === 'books'">
          <p v-if="books.error" class="notice error" role="status">{{ books.error }}</p>
          <p v-else-if="!books.items.length" class="notice" role="status">{{ tryingHtml || books.loading ? 'Ищем книги…' : 'Книги не найдены.' }}</p>
          <div v-if="books.items.length" class="catalog-results">
            <CatalogBookCard v-for="book in books.items" :key="book.id" :book="book" @open="showBook(book)" @save="choose(book)" />
          </div>
          <button v-if="books.hasNext || books.error" class="secondary more" type="button" :disabled="searching"
            @click="books.hasNext ? loadBooks(true) : search()">{{ books.error ? 'Повторить' : 'Показать ещё' }}</button>
        </template>
        <template v-if="searched && resultMode === 'authors'">
          <p v-if="authors.error" class="notice error" role="status">{{ authors.error }}</p>
          <p v-else-if="!authors.items.length" class="notice" role="status">{{ tryingHtml || authors.loading ? 'Ищем авторов…' : 'Авторы не найдены.' }}</p>
          <div v-if="authors.items.length" class="catalog-results">
            <CatalogAuthorCard v-for="author in authors.items" :key="author.id" :author="author" @open="showProfile('author', author)" />
          </div>
          <button v-if="authors.hasNext || authors.error" class="secondary more" type="button" :disabled="searching"
            @click="authors.hasNext ? loadAuthors(true) : search()">{{ authors.error ? 'Повторить' : 'Показать ещё' }}</button>
        </template>
      </section>

      <CatalogFavorites v-else-if="tab === 'favorites'" @open="openFavorite" />
      <ReaderFiles v-else-if="tab === 'files'" :reader="reader" :volumes="volumes" @connect="tab = 'settings'" />

      <section v-else>
        <header class="hero"><div><h1>Настройки</h1><p>Ридер и каталоги на одном экране.</p></div></header>
        <form class="card fields" @submit.prevent="connect">
          <h2>PocketBook</h2>
          <label>Адрес с экрана ридера<input v-model.trim="address" placeholder="192.168.1.42:8080" autocomplete="off" required></label>
          <p>Открой PocketBook-WiFi на ридере и подключи телефон к той же сети.</p>
          <p v-if="connectionError" class="notice error" role="status">{{ connectionError }}</p>
          <p v-else-if="reader" class="notice" role="status">{{ volumes.map(volume => volume.label).join(' · ') }}</p>
          <button class="primary" :disabled="connecting || !native">{{ connecting ? 'Подключаемся…' : 'Подключить' }}</button>
        </form>
        <form class="card fields" @submit.prevent="saveCatalogs">
          <h2>OPDS-каталоги</h2>
          <label>Адреса по порядку, по одному на строку<textarea v-model="catalogs" rows="4" spellcheck="false" /></label>
          <p v-if="settingsMessage" class="notice" :class="{ error: settingsError }" role="status">{{ settingsMessage }}</p>
          <button class="primary">Сохранить адреса</button>
        </form>
      </section>
    </main>

    <div v-if="selected" class="scrim" @click.self="!sending && (selected = undefined)">
      <section class="sheet" role="dialog" aria-modal="true" aria-labelledby="send-heading">
        <header>
          <div><h2 id="send-heading">Сохранить на ридер</h2><p>{{ selected.title }}</p></div>
          <button type="button" class="secondary" aria-label="Закрыть" :disabled="sending" @click="selected = undefined">×</button>
        </header>
        <form class="fields" @submit.prevent="send">
          <fieldset :disabled="sending">
            <div class="field-pair">
              <label>Накопитель<select v-model="destinationVolume" required><option v-for="volume in volumes" :key="volume.id" :value="volume.id">{{ volume.label }}</option></select></label>
              <label>Формат<select v-model="format"><option v-for="item in availableFormats" :key="item" :value="item">{{ formats[item].label }}</option></select></label>
            </div>
            <label>Папка<input v-model="destinationPath" placeholder="Корень накопителя"></label>
            <button class="secondary" type="button" @click="choosingFolder = !choosingFolder; choosingFolder && listFolders('')">Выбрать существующую папку</button>
            <div v-if="choosingFolder" class="folder-picker">
              <strong>{{ pickerPath || 'Корень накопителя' }}</strong>
              <p v-if="folderLoading">Загружаем папки…</p>
              <template v-else-if="folderError">
                <p class="notice error" role="status">{{ folderError }}</p>
                <button class="secondary" type="button" @click="listFolders(pickerPath)">Повторить</button>
              </template>
              <template v-else>
                <button v-if="pickerPath" class="secondary" type="button" @click="listFolders(pickerPath.split('/').slice(0, -1).join('/'))">↑ На уровень выше</button>
                <button v-for="folder in folders" :key="folder.name" class="secondary" type="button" @click="listFolders([pickerPath, folder.name].filter(Boolean).join('/'))">{{ folder.name }}</button>
                <button class="secondary" type="button" @click="destinationPath = pickerPath; choosingFolder = false">Выбрать эту папку</button>
              </template>
            </div>
            <label>Имя файла<input v-model="destinationName" required maxlength="160"></label>
          </fieldset>
          <p v-if="transferMessage" class="notice" :class="{ error: transferError }" role="status">{{ transferMessage }}</p>
          <button class="primary" :disabled="sending">{{ sending ? 'Передаём…' : 'Скачать и сохранить' }}</button>
        </form>
      </section>
    </div>
  </div>
</template>
