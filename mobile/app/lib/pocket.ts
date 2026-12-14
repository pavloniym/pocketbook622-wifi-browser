import { registerPlugin } from '@capacitor/core'

export const catalogDefaults = [
  'https://flisland.net/opds',
  'https://flibusta.is/opds',
  'https://flibusta.site/opds',
]

export const formats = {
  fb2: { label: 'FB2', extension: 'fb2' },
  epub: { label: 'EPUB', extension: 'epub' },
  mobi: { label: 'MOBI', extension: 'mobi' },
}

export type Format = keyof typeof formats
export type Volume = { id: string, label: string }
export type ReaderEntry = { name: string, directory: boolean, size?: number, modified?: string }
type ReaderTarget = { reader: string, volume: string, path: string }
export type BookTarget = ReaderTarget & { name: string, format: Format }
type ReaderMutation = ReaderTarget & (
  { operation: 'rename', name: string } |
  { operation: 'move', toVolume: string, toPath: string } |
  { operation: 'delete' }
)

export type Book = {
  id: string
  title: string
  authors: string[]
  series: string
  seriesRef?: { id: string, name: string, catalog: string }
  seriesNumber?: number
  authorRefs?: { id: string, name: string, catalog: string }[]
  description?: string
  cover?: string
  genres?: string[]
  sources: Partial<Record<Format, string>>
  catalog: string
}

export function errorCode(error: unknown): string {
  return typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
    ? error.code
    : ''
}

export function errorMessage(error: unknown, fallback = 'Операцию не удалось выполнить.') {
  if (typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string') {
    return error.message.trim() || fallback
  }
  return typeof error === 'string' && error.trim() ? error.trim() : fallback
}

export function catalogHttpError(status: number) {
  switch (status) {
    case 401: return new Error('Для этой страницы нужна авторизация.')
    case 403: return new Error('Источник запретил доступ. Проверь доступность зеркала.')
    case 404: return new Error('Страница не найдена на этом зеркале.')
    case 429: return new Error('Источник ограничил число запросов. Попробуй чуть позже.')
    default: return new Error(status >= 500 ? `Источник временно недоступен (HTTP ${status}).` : `Каталог ответил HTTP ${status}.`)
  }
}

export const network = registerPlugin<{
  get(options: { url: string, maxBytes?: number, timeoutMs?: number }): Promise<{ status: number, data: string, url: string }>
  transfer(options: BookTarget & { url: string }): Promise<void>
  mutate(options: ReaderMutation): Promise<void>
  uploadLocal(options: ReaderTarget): Promise<void>
  downloadLocal(options: ReaderTarget & { name: string }): Promise<void>
}>('PocketNetwork')

export function readerOrigin(value: string) {
  const input = value.trim()
  let url: URL
  try {
    url = new URL(input.includes('://') ? input : `http://${input}`)
  } catch {
    throw new Error('Введи локальный IP-адрес с экрана PocketBook.')
  }
  const parts = url.hostname.split('.').map(Number)
  const [a, b = 0] = parts
  const local = a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)
  if (url.protocol !== 'http:' || parts.length !== 4 || !local || url.username || url.password
    || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Введи локальный IP-адрес с экрана PocketBook.')
  }
  if (!url.port) url.port = '8080'
  return url.origin
}

export function searchEndpoint(value: string): URL {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    throw new Error('Введи корректный HTTPS-адрес каталога.')
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) {
    throw new Error('Для каталогов нужен HTTPS-адрес без логина и пароля.')
  }
  const path = url.pathname.replace(/\/+$/, '')
  if (!path.endsWith('/opds/search')) url.pathname = path.endsWith('/opds') ? `${path}/search` : `${path}/opds/search`
  return url
}

export function catalogEndpoints(input: string): string[] {
  const values = input.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  if (!values.length || values.length > 6) throw new Error('Укажи от одного до шести адресов каталогов.')
  return [...new Set(values.map(value => searchEndpoint(value).href))]
}

export async function readerData<T>(reader: string, route: 'files' | 'volumes', params?: Record<string, string>) {
  const url = new URL(`/api/${route}`, reader)
  if (params) url.search = new URLSearchParams(params).toString()
  let response
  try {
    response = await network.get({ url: url.href, timeoutMs: 6000 })
  } catch (error) {
    throw new Error(errorMessage(error, 'Не удалось связаться с PocketBook. Проверь Wi-Fi и адрес ридера.'))
  }
  let data: unknown
  try {
    data = JSON.parse(response.data)
  } catch {
    throw new Error(response.status === 200 ? 'PocketBook вернул нечитаемый ответ.' : `PocketBook ответил HTTP ${response.status}.`)
  }
  if (response.status !== 200) {
    const detail = data && typeof data === 'object' && 'error' in data ? data.error : undefined
    throw new Error(errorMessage(detail, `PocketBook ответил HTTP ${response.status}.`))
  }
  if (!Array.isArray(data)) throw new Error('PocketBook вернул неожиданный ответ.')
  if (route === 'volumes' && data.some(item => !item || typeof item.id !== 'string' || typeof item.label !== 'string')) {
    throw new Error('PocketBook вернул некорректный список накопителей.')
  }
  if (route === 'files' && data.some(item => !item || typeof item.name !== 'string' || typeof item.directory !== 'boolean')) {
    throw new Error('PocketBook вернул некорректный список файлов.')
  }
  return data as T
}

function children(node: Element, name: string) {
  return Array.from(node.children).filter(child => child.localName === name)
}

function childText(node: Element, name: string) {
  return children(node, name)[0]?.textContent?.trim() || ''
}

export function catalogText(value: string) {
  const template = document.createElement('template')
  template.innerHTML = value
  template.content.querySelectorAll('script, style, iframe').forEach(element => element.remove())
  template.content.querySelectorAll('br, p, li').forEach(element => element.after('\n'))
  return (template.content.textContent || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
}

export function parseCatalogBooks(xml: string, base: string, address: string) {
  const feed = new DOMParser().parseFromString(xml, 'application/xml').documentElement
  if (feed.localName !== 'feed' || feed.namespaceURI !== 'http://www.w3.org/2005/Atom') {
    throw new Error('Источник вернул некорректный OPDS-ответ.')
  }

  const books: Book[] = children(feed, 'entry').flatMap((entry) => {
    const title = childText(entry, 'title')
    const people = children(entry, 'author').map(author => ({
      name: childText(author, 'name'),
      id: childText(author, 'uri').match(/(?:\/a\/|\/opds\/author\/)(\d+)/)?.[1] || '',
    })).filter(author => author.name)
    const authors = people.map(author => author.name)
    const authorRefs = people.filter(author => author.id).map(author => ({ ...author, catalog: address }))
    const links = children(entry, 'link')
    const sources: Book['sources'] = {}
    let id = ''
    let cover = ''
    for (const link of links) {
      const href = link.getAttribute('href')
      const rel = link.getAttribute('rel')
      if (!href) continue
      try {
        const url = new URL(href, base)
        if (url.protocol === 'https:' && !url.username && !url.password && rel?.endsWith('/image')) cover ||= url.href
        const person = url.pathname.match(/^\/opds\/author\/(\d+)\/?$/)
        if (person && rel === 'related' && authors.length === 1 && !authorRefs.length) {
          authorRefs.push({ id: person[1]!, name: authors[0]!, catalog: address })
        }
        const record = url.pathname.match(/^\/b\/(\d+)\/?$/)
        const download = url.pathname.match(/\/b\/(\d+)\/(fb2|epub|mobi)(?:\/opds)?$/)
        if (record && rel === 'alternate') id ||= record[1]!
        if (download && rel?.includes('/acquisition') && !rel.endsWith('/disabled')
          && url.protocol === 'https:' && !url.username && !url.password) {
          id ||= download[1]!
          if (id === download[1]) sources[download[2] as Format] = url.href
        }
      } catch {
        continue
      }
    }
    const seriesLink = links.find(link => /\/opds\/sequencebooks\/\d+/.test(link.getAttribute('href') || ''))
    const seriesId = seriesLink?.getAttribute('href')?.match(/\/opds\/sequencebooks\/(\d+)/)?.[1]
    const seriesMatch = seriesLink?.getAttribute('title')?.match(/"(.+)"|«(.+)»/)
    const series = seriesMatch?.[1] || seriesMatch?.[2] || ''
    const content = childText(entry, 'summary') || childText(entry, 'content')
    const description = catalogText(content)
    const number = description.match(/(?:^|\n)\s*(?:Серия[^\n]*?)?(?:№|#)\s*(\d+)/i)?.[1]
    const genres = [...new Set(children(entry, 'category').map(category => category.getAttribute('label')).filter((value): value is string => !!value))]
    if (!title || !id) return []
    return [{
      id, title, authors, authorRefs, sources, series, description, cover, genres, catalog: address,
      seriesRef: seriesId && series ? { id: seriesId, name: series, catalog: address } : undefined,
      seriesNumber: number ? Number(number) : undefined,
    }]
  })
  const total = Number(childText(feed, 'totalResults'))
  const start = Number(childText(feed, 'startIndex'))
  const size = Number(childText(feed, 'itemsPerPage'))
  const hasNext = children(feed, 'link').some(link => link.getAttribute('rel') === 'next')
    || (size > 0 && start + size < total)
  return { books, hasNext }
}

export async function searchCatalog(address: string, query: string, page: number) {
  const endpoint = new URL(address)
  endpoint.searchParams.set('searchType', 'books')
  endpoint.searchParams.set('searchTerm', query)
  endpoint.searchParams.set('pageNumber', String(page))
  let failure: unknown
  // OPDS search and OpenSearch pagination are adapted from flibusta-api (MIT).
  for (const pathname of [endpoint.pathname, endpoint.pathname.replace(/\/search$/, '/opensearch')]) {
    const source = new URL(endpoint)
    source.pathname = pathname
    try {
      const response = await network.get({ url: source.href, maxBytes: 2 * 1024 * 1024 })
      if (response.status !== 200) throw catalogHttpError(response.status)
      return parseCatalogBooks(response.data, response.url || source.href, address)
    } catch (error) {
      failure = error
    }
  }
  throw failure
}

export function safeName(value: string, fallback = '', maxLength = 60) {
  return [...value.replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').trim().replace(/^\.+|[. ]+$/g, '').trim()]
    .slice(0, maxLength).join('') || fallback
}

export function fileName(value: string, format: Format, maxLength = 160) {
  const stem = safeName(value.trim().replace(/\.(fb2(?:\.zip)?|epub|mobi|zip)$/i, ''), 'Книга', maxLength)
  return `${stem}.${formats[format].extension}`
}
