/*
 * Author search and alphabetical author-feed routes adapted from
 * https://github.com/ynhhoJ/flibusta-api (src/api/getAuthors.ts and getBooksByAuthorOpds.ts).
 *
 * MIT License
 *
 * Copyright (c) 2021 Ваня
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
import { catalogHttpError, errorCode, errorMessage, network, parseCatalogBooks, searchCatalog } from './pocket'
import type { Book, BookTarget } from './pocket'

export interface CatalogAuthor {
  id: string
  name: string
  catalog: string
  details?: string
  portrait?: string
}

export interface CatalogSeries {
  id: string
  name: string
  catalog: string
}

export interface BookComment {
  author: string
  text: string
  date?: string
}

const atomNamespace = 'http://www.w3.org/2005/Atom'
const textLimit = 2 * 1024 * 1024

function catalogUrl(address: string, route: string) {
  const url = new URL(address)
  const path = url.pathname.replace(/\/opds(?:\/.*)?$/, '').replace(/\/+$/, '')
  url.pathname = `${path}/${route}`
  url.hash = ''
  return url
}

function recordId(id: string) {
  if (!/^\d+$/.test(id)) throw new Error('Некорректный идентификатор каталога.')
  return id
}

async function request(url: URL, timeoutMs?: number) {
  const response = await network.get({ url: url.href, maxBytes: textLimit, timeoutMs })
  if (response.status !== 200) throw catalogHttpError(response.status)
  return { text: response.data, base: response.url || url.href }
}

function atom(text: string) {
  const root = new DOMParser().parseFromString(text, 'application/xml').documentElement
  if (root.localName !== 'feed' || root.namespaceURI !== atomNamespace) {
    throw new Error('Каталог вернул некорректный OPDS-ответ.')
  }
  return root
}

function nodes(element: Element, name: string) {
  return Array.from(element.children).filter(node => node.localName === name)
}

function field(element: Element, name: string) {
  return nodes(element, name)[0]?.textContent?.trim() || ''
}

function html(text: string) {
  const template = document.createElement('template')
  template.innerHTML = text
  return template.content
}

function plainText(container: ParentNode & Node) {
  container.querySelectorAll('script, style').forEach(element => element.remove())
  container.querySelectorAll('br, hr').forEach(element => element.replaceWith('\n'))
  container.querySelectorAll('p, div, li, blockquote').forEach(element => element.append('\n'))
  return (container.textContent || '').split('\n').map(line => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean).join('\n')
}

function imageUrl(value: string | null | undefined, base: string) {
  if (!value) return undefined
  try {
    const url = new URL(value, base)
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href
  } catch {
    return undefined
  }
  return undefined
}

function hasNext(feed: Element, entryCount: number) {
  if (nodes(feed, 'link').some(link => link.getAttribute('rel') === 'next')) return true
  const total = field(feed, 'totalResults')
  const start = field(feed, 'startIndex')
  return Boolean(total && start && entryCount && Number(start) + entryCount < Number(total))
}

function atomAuthors(text: string, base: string, address: string) {
  const feed = atom(text)
  const entries = nodes(feed, 'entry')
  const authors = entries.flatMap((entry): CatalogAuthor[] => {
    const id = field(entry, 'id').match(/^tag:author:(\d+)$/)?.[1]
    const name = field(entry, 'title')
    if (!id || !name) return []
    const portrait = nodes(entry, 'link').find(link => link.getAttribute('rel') === 'http://opds-spec.org/image')
    return [{
      id, name, catalog: address, details: plainText(html(field(entry, 'content'))) || undefined,
      portrait: imageUrl(portrait?.getAttribute('href'), base),
    }]
  })
  return { authors, hasNext: hasNext(feed, entries.length) }
}

function htmlSection(main: Element, pattern: RegExp) {
  const heading = Array.from(main.querySelectorAll('h3')).find(node => pattern.test(node.textContent || ''))
  const list = heading?.nextElementSibling
  const rows = Array.from(list?.localName === 'ul' ? list.children : [])
  const counts = heading?.textContent?.match(/(\d+)\s*[-–]\s*(\d+)\s+из\s+(\d+)/)
  return { rows, hasNext: counts ? Number(counts[2]) < Number(counts[3]) : rows.length > 0 && !!main.querySelector('.pager-next a') }
}

function htmlAuthor(link: Element, address: string): CatalogAuthor | undefined {
  const id = link.getAttribute('href')?.match(/^\/a\/(\d+)\/?$/)?.[1]
  const name = link.textContent?.trim()
  return id && name ? { id, name, catalog: address } : undefined
}

export async function searchHtml(address: string, query: string, page: number) {
  // Search flags and list parsing are adapted from flibusta-api (MIT).
  const url = catalogUrl(address, 'booksearch')
  url.searchParams.set('ask', query)
  if (page) url.searchParams.set('page', String(page))
  url.searchParams.set('cha', 'on')
  url.searchParams.set('chb', 'on')
  const { text } = await request(url, 6000)
  const main = html(text).querySelector('#main')
  if (!main?.querySelector('form[action="/booksearch"] input[name="ask"]')) {
    throw new Error('Каталог вернул некорректную страницу поиска.')
  }

  const bookSection = htmlSection(main, /найденн?[^ ]* книги/i)
  const authorSection = htmlSection(main, /найденн?[^ ]* (?:писатели|авторы)/i)
  const books = bookSection.rows.flatMap((row): Book[] => {
    const link = row.querySelector('a[href^="/b/"]')
    const id = link?.getAttribute('href')?.match(/^\/b\/(\d+)\/?$/)?.[1]
    const title = link?.textContent?.trim()
    if (!id || !title) return []
    const authorRefs = Array.from(row.querySelectorAll('a[href^="/a/"]'))
      .map(author => htmlAuthor(author, address)).filter((author): author is CatalogAuthor => !!author)
    return [{ id, title, authors: authorRefs.map(author => author.name), authorRefs, sources: {}, series: '', catalog: address }]
  })
  const authors = authorSection.rows.flatMap((row): CatalogAuthor[] => {
    const link = row.querySelector('a[href^="/a/"]')
    const author = link && htmlAuthor(link, address)
    if (!author) return []
    const details = row.textContent?.slice(link.textContent?.length || 0).trim()
    return [{ ...author, details }]
  })
  return { books, authors, hasMoreBooks: bookSection.hasNext, hasMoreAuthors: authorSection.hasNext }
}

export async function searchAuthors(address: string, query: string, page: number) {
  const url = catalogUrl(address, 'opds/search')
  url.searchParams.set('searchTerm', query)
  url.searchParams.set('searchType', 'authors')
  url.searchParams.set('pageNumber', String(page))
  const { text, base } = await request(url)
  return atomAuthors(text, base, address)
}

async function authorProfile(author: CatalogAuthor) {
  const id = recordId(author.id)
  try {
    const { text, base } = await request(catalogUrl(author.catalog, `opds/author/${id}`))
    const entry = nodes(atom(text), 'entry').find(item => field(item, 'id') === `tag:author:bio:${id}`)
    if (entry) {
      const biography = plainText(html(field(entry, 'content'))) || undefined
      const portrait = nodes(entry, 'link').find(link => link.getAttribute('rel') === 'http://opds-spec.org/image')
      return { biography, portrait: imageUrl(portrait?.getAttribute('href'), base) || author.portrait }
    }
  } catch {
    // Older mirrors may expose biographies only via the author's HTML page.
  }

  const { text, base } = await request(catalogUrl(author.catalog, `a/${id}`))
  const profile = html(text).querySelector('#divabio')
  return {
    biography: profile ? plainText(profile) || undefined : undefined,
    portrait: imageUrl(profile?.querySelector('img')?.getAttribute('src'), base) || author.portrait,
  }
}

async function booksAt(url: URL, address: string) {
  const { text, base } = await request(url)
  const result = parseCatalogBooks(text, base, address)
  const feed = atom(text)
  return { ...result, hasNext: result.hasNext || hasNext(feed, nodes(feed, 'entry').length) }
}

export async function loadAuthor(author: CatalogAuthor, page: number) {
  const id = recordId(author.id)
  // The alphabet feed uses the path segment, not a query parameter, for pagination.
  const url = catalogUrl(author.catalog, `opds/author/${id}/alphabet/${page}`)
  const [results, profile] = await Promise.all([
    booksAt(url, author.catalog),
    page === 0 ? authorProfile(author).catch(() => ({ portrait: author.portrait })) : Promise.resolve({}),
  ])
  return { ...results, ...profile } as typeof results & { biography?: string, portrait?: string }
}

export async function loadSeries(series: CatalogSeries, page: number) {
  const url = catalogUrl(series.catalog, `opds/sequencebooks/${recordId(series.id)}${page ? `/${page}` : ''}`)
  return booksAt(url, series.catalog)
}

function bookComment(entry: Element): BookComment | undefined {
  const author = entry.querySelector('b > a[href^="/polka/show/"], b > a[href^="/user/"]')
  if (!author?.textContent?.trim()) return undefined

  const name = author.textContent.trim()
  const metadata = Array.from(entry.childNodes).find(node => node.nodeType === Node.TEXT_NODE)?.textContent || ''
  const date = metadata.match(/\b\d{2}[-.]\d{2}[-.]\d{4}\b/)?.[0]
  const breakNode = Array.from(entry.children).find(node => node.localName === 'br')
  if (!breakNode) return undefined
  const content = document.createDocumentFragment()
  for (let node = breakNode.nextSibling; node; node = node.nextSibling) {
    content.append(node.cloneNode(true))
  }
  const text = plainText(content)
  return text ? { author: name, text, date } : undefined
}

export async function loadBookDetails(book: Book, timeoutMs?: number) {
  const id = recordId(book.id)
  const url = catalogUrl(book.catalog, `b/${id}`)
  const webpage = url.href
  const { text, base } = await request(url, timeoutMs)
  const main = html(text).querySelector('#main')
  if (!main?.querySelector('h1.title')) throw new Error('Каталог вернул некорректную карточку книги.')

  const heading = Array.from(main.querySelectorAll('h2')).find(node => node.textContent?.trim() === 'Аннотация')
  const paragraphs = []
  for (let node = heading?.nextElementSibling; node; node = node.nextElementSibling) {
    if (['p', 'blockquote'].includes(node.localName)) paragraphs.push(plainText(node))
    else if (!['br', 'img'].includes(node.localName)) break
  }
  const comments = Array.from(main.querySelectorAll(`.container_${id}`))
    .map(bookComment).filter((comment): comment is BookComment => !!comment)

  const title = main.querySelector('h1.title')?.textContent?.trim().replace(/\s+\((?:fb2|epub|mobi|pdf|djvu|docx?|rtf|txt|zip)\)$/i, '') || ''
  const sources: Book['sources'] = {}
  for (const link of main.querySelectorAll(`a[href^="/b/${id}/"]`)) {
    const href = link.getAttribute('href')
    const format = href?.match(/\/(fb2|epub|mobi)(?:\/opds)?$/)?.[1] as keyof typeof sources | undefined
    if (href && format) sources[format] = new URL(href, base).href
  }
  const cover = imageUrl(main.querySelector('img[alt="Cover image"]')?.getAttribute('src'), base)
  const genres = [...new Set(Array.from(main.querySelectorAll('a.genre'), item => item.textContent?.trim() || '').filter(Boolean))]
  const seriesLink = main.querySelector('a[href^="/s/"]')
  const seriesId = seriesLink?.getAttribute('href')?.match(/^\/s\/(\d+)\/?$/)?.[1]
  const seriesName = seriesLink?.textContent?.trim()
  const series = seriesId && seriesName ? { id: seriesId, name: seriesName, catalog: book.catalog } : undefined

  return { description: paragraphs.filter(Boolean).join('\n') || undefined, comments, webpage, title, sources, cover, genres, series }
}

// OPDS titles can include an original title or edition in brackets that the HTML heading omits.
function searchTitle(title: string) {
  return title.replace(/(?:\s*\[[^\[\]]*\])+$/, '').trim() || title
}

export function matchesTitle(title: string, candidate: string) {
  return title === candidate || searchTitle(title) === candidate || title === searchTitle(candidate)
}

function metadataOnly(url: string) {
  return /^(?:www\.)?flisland\.net$/.test(new URL(url).hostname)
}

export async function transferBook(book: Book, catalogs: string[], target: BookTarget) {
  const tried = new Set<string>()
  const failures = new Map<string, string>()
  const { format } = target

  async function send(url?: string) {
    if (!url || metadataOnly(url) || tried.has(url)) return false
    tried.add(url)
    try {
      await network.transfer({ ...target, url })
      return true
    } catch (error) {
      if (errorCode(error) === 'UPLOAD_FAILED') throw error
      failures.set(new URL(url).hostname, errorMessage(error))
      return false
    }
  }

  if (await send(book.sources[format])) return
  const mirrors = [...new Set([book.catalog, ...catalogs])].filter(address => !metadataOnly(address))
  if (!mirrors.length) throw new Error('Flisland предоставляет только каталог. Добавь зеркало для скачивания в настройках.')

  for (const address of mirrors) {
    const host = new URL(address).hostname
    const details = await loadBookDetails({ ...book, catalog: address }, 6500).catch(() => undefined)
    if (details && matchesTitle(book.title, details.title) && await send(details.sources[format])) return

    // A mirror can have separate HTML and OPDS download links. Try both before moving on.
    const result = await searchCatalog(address, searchTitle(book.title), 0).catch((error) => {
      if (!failures.has(host)) failures.set(host, errorMessage(error))
    })
    const match = result?.books.find(item => item.id === book.id && matchesTitle(book.title, item.title))
    if (await send(match?.sources[format])) return
  }

  if (failures.size) throw new Error([...failures].map(([host, message]) => `${host} · ${message}`).join('\n'))
  throw new Error('Книга в этом формате не найдена на доступных зеркалах.')
}
