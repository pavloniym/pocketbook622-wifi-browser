<script setup lang="ts">
import { errorCode, errorMessage, network, readerData } from '~/lib/pocket'
import type { ReaderEntry, Volume } from '~/lib/pocket'

const props = defineProps<{ reader: string, volumes: Volume[] }>()
const emit = defineEmits<{ connect: [] }>()

const volume = ref('')
const folder = ref('')
const filter = ref('')
const entries = ref<ReaderEntry[]>([])
const loading = ref(false)
const busy = ref(false)
const browseError = ref('')
const notice = ref('')
const noticeError = ref(false)
let browseRequest = 0

const modal = ref<HTMLDialogElement>()
const selected = ref<ReaderEntry>()
const operation = ref<'menu' | 'rename' | 'delete' | 'move'>('menu')
const actionError = ref('')
const newName = ref('')
const targetVolume = ref('')
const targetFolder = ref('')
const targetEntries = ref<ReaderEntry[]>([])
const targetLoading = ref(false)
const targetError = ref('')
let targetRequest = 0

const collator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' })
const bytes = new Intl.NumberFormat('ru', { maximumFractionDigits: 1 })

const crumbs = computed(() => breadcrumbs(folder.value))
const targetCrumbs = computed(() => breadcrumbs(targetFolder.value))
const visible = computed(() => {
  const search = filter.value.trim().toLocaleLowerCase('ru')
  return entries.value.filter(entry => !search || entry.name.toLocaleLowerCase('ru').includes(search))
})
const sameDestination = computed(() => targetVolume.value === volume.value && targetFolder.value === folder.value)
const actionTitle = computed(() => ({
  menu: 'Действия', rename: 'Переименовать', move: 'Переместить', delete: 'Удалить',
})[operation.value])

function breadcrumbs(path: string) {
  const parts = path ? path.split('/') : []
  return [
    { label: 'Корень', path: '' },
    ...parts.map((label, index) => ({ label, path: parts.slice(0, index + 1).join('/') })),
  ]
}

function join(parent: string, name: string) {
  return parent ? `${parent}/${name}` : name
}

function formatSize(size?: number) {
  if (typeof size !== 'number' || !Number.isFinite(size) || size < 0) return ''
  const units = ['Б', 'КБ', 'МБ', 'ГБ']
  let value = size
  let index = 0
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index++
  }
  return `${bytes.format(value)} ${units[index]}`
}

function setNotice(text: string, isError = false) {
  notice.value = text
  noticeError.value = isError
}

async function list(storage: string, path: string) {
  const result = await readerData<ReaderEntry[]>(props.reader, 'files', { volume: storage, path })
  if (!Array.isArray(result)) throw new Error('Ридер вернул некорректный список файлов.')
  return result.sort((first, second) =>
    Number(second.directory) - Number(first.directory) || collator.compare(first.name, second.name))
}

async function openFolder(path: string, keepFilter = false) {
  const request = ++browseRequest
  folder.value = path
  if (!keepFilter) filter.value = ''
  entries.value = []
  browseError.value = ''
  loading.value = !!(props.reader && volume.value)
  if (!loading.value) return

  try {
    const found = await list(volume.value, path)
    if (request === browseRequest) entries.value = found
  } catch (error) {
    if (request === browseRequest) browseError.value = errorMessage(error, 'Не удалось открыть папку.')
  } finally {
    if (request === browseRequest) loading.value = false
  }
}

function changeVolume() {
  setNotice('')
  void openFolder('')
}

watch([() => props.reader, () => props.volumes], ([reader, volumes], previous) => {
  const current = reader && volumes.some(item => item.id === volume.value) ? volume.value : volumes[0]?.id || ''
  const sameReader = reader === previous?.[0]
  const sameVolume = current === volume.value
  volume.value = current
  setNotice('')
  if (!sameReader || !sameVolume || !reader) modal.value?.close()
  void openFolder(sameReader && sameVolume ? folder.value : '', sameReader && sameVolume)
}, { immediate: true })

onBeforeUnmount(() => {
  browseRequest++
  targetRequest++
})

function showActions(entry: ReaderEntry) {
  selected.value = entry
  operation.value = 'menu'
  actionError.value = ''
  setNotice('')
  modal.value?.showModal()
}

function closeActions() {
  if (busy.value) return
  modal.value?.close()
}

function showRename() {
  if (!selected.value) return
  newName.value = selected.value.name
  operation.value = 'rename'
}

function showDelete() {
  operation.value = 'delete'
}

function showMove() {
  targetVolume.value = volume.value
  operation.value = 'move'
  void openTarget(folder.value)
}

function validTarget(path: string) {
  const entry = selected.value
  if (!entry?.directory || targetVolume.value !== volume.value) return true
  const source = join(folder.value, entry.name)
  const normalize = (value: string) => value.toLocaleLowerCase('ru')
  const target = normalize(path)
  return target !== normalize(source) && !target.startsWith(`${normalize(source)}/`)
}

async function openTarget(path: string) {
  if (!validTarget(path)) return
  const request = ++targetRequest
  targetFolder.value = path
  targetLoading.value = true
  targetError.value = ''
  targetEntries.value = []
  try {
    const found = await list(targetVolume.value, path)
    if (request === targetRequest) targetEntries.value = found.filter(entry =>
      entry.directory && validTarget(join(path, entry.name)))
  } catch (error) {
    if (request === targetRequest) targetError.value = errorMessage(error, 'Не удалось открыть папку назначения.')
  } finally {
    if (request === targetRequest) targetLoading.value = false
  }
}

async function upload() {
  if (busy.value || !props.reader || !volume.value) return
  const location = { reader: props.reader, volume: volume.value, path: folder.value }
  busy.value = true
  setNotice('')
  try {
    await network.uploadLocal(location)
    if (location.reader === props.reader && location.volume === volume.value && location.path === folder.value) {
      await openFolder(location.path, true)
      setNotice('Файл отправлен на PocketBook.')
    }
  } catch (error) {
    if (errorCode(error) !== 'CANCELLED') setNotice(errorMessage(error, 'Не удалось отправить файл на PocketBook.'), true)
  } finally {
    busy.value = false
  }
}

async function download() {
  const entry = selected.value
  if (busy.value || !entry || entry.directory) return
  const location = { reader: props.reader, volume: volume.value, path: join(folder.value, entry.name), name: entry.name }
  busy.value = true
  actionError.value = ''
  try {
    await network.downloadLocal(location)
    modal.value?.close()
    setNotice('Файл сохранён на телефон.')
  } catch (error) {
    if (errorCode(error) !== 'CANCELLED') actionError.value = errorMessage(error, 'Не удалось скачать файл с PocketBook.')
  } finally {
    busy.value = false
  }
}

async function apply() {
  const entry = selected.value
  const action = operation.value
  if (busy.value || !entry || action === 'menu') return
  actionError.value = ''
  const name = newName.value
  if (action === 'rename' && (!name.trim() || name.startsWith('.') || /[. ]$/.test(name)
    || /[\\/:*?"<>|\x00-\x1f]/.test(name) || new TextEncoder().encode(name).length > 255)) {
    actionError.value = 'Введи допустимое имя без разделителей и специальных символов.'
    return
  }
  if (action === 'move' && (sameDestination.value || !validTarget(targetFolder.value) || targetLoading.value || targetError.value)) return
  const location = { reader: props.reader, volume: volume.value, path: folder.value }
  const source = { ...location, path: join(location.path, entry.name) }
  busy.value = true
  try {
    if (action === 'rename') await network.mutate({ ...source, operation: action, name })
    else if (action === 'move') {
      await network.mutate({ ...source, operation: action, toVolume: targetVolume.value, toPath: targetFolder.value })
    } else await network.mutate({ ...source, operation: action })
    modal.value?.close()
    if (location.reader === props.reader && location.volume === volume.value && location.path === folder.value) {
      await openFolder(location.path, true)
      setNotice({ rename: 'Имя изменено.', move: 'Перемещение завершено.', delete: 'Удалено.' }[action])
    }
  } catch (error) {
    actionError.value = errorMessage(error, 'Не удалось выполнить операцию.')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="reader-files">
    <header class="hero files-hero">
      <div>
        <h1>Файлы на PocketBook</h1>
        <p>Открывай папки и передавай файлы по Wi‑Fi.</p>
      </div>
      <span class="hero-folder" aria-hidden="true" />
    </header>

    <div v-if="!reader" class="card fields">
      <h2>Подключи ридер</h2>
      <p>Запусти PocketBook-WiFi и введи адрес с экрана ридера.</p>
      <button class="primary" type="button" @click="emit('connect')">Перейти к подключению</button>
    </div>

    <div v-else-if="!volumes.length" class="card fields">
      <h2>Нет доступных накопителей</h2>
      <button class="secondary" type="button" @click="emit('connect')">Проверить подключение</button>
    </div>

    <div v-else class="file-panel">
      <div class="file-tools">
        <label class="volume-label">Накопитель
          <select v-model="volume" :disabled="busy" @change="changeVolume">
            <option v-for="item in volumes" :key="item.id" :value="item.id">{{ item.label }}</option>
          </select>
        </label>
        <div class="tool-buttons">
          <button class="secondary" type="button" :disabled="busy || loading" @click="openFolder(folder, true)">Обновить</button>
          <button class="primary" type="button" :disabled="busy || loading" @click="upload">Загрузить с телефона</button>
        </div>
      </div>

      <nav class="crumbs" aria-label="Текущая папка">
        <template v-for="(crumb, index) in crumbs" :key="crumb.path">
          <span v-if="index" aria-hidden="true">/</span>
          <span v-if="index === crumbs.length - 1" aria-current="location">{{ crumb.label }}</span>
          <button v-else type="button" :disabled="busy" @click="openFolder(crumb.path)">{{ crumb.label }}</button>
        </template>
      </nav>

      <label class="sr-only" for="reader-file-filter">Фильтр по имени</label>
      <input id="reader-file-filter" v-model="filter" class="file-filter" type="search" placeholder="Фильтр по имени" :disabled="loading || !!browseError">

      <p v-if="notice" class="notice" :class="{ error: noticeError }" role="status">{{ notice }}</p>
      <p v-if="busy" class="notice" role="status">Операция выполняется…</p>
      <p v-if="loading" class="notice" role="status">Загружаем файлы…</p>
      <p v-else-if="browseError" class="notice error" role="alert">{{ browseError }}</p>
      <p v-else-if="!visible.length" class="notice" role="status">{{ filter.trim() ? 'Совпадений нет.' : 'Папка пуста.' }}</p>

      <ul v-else class="file-list">
        <li v-for="entry in visible" :key="entry.name" class="file-row">
          <button class="file-item" type="button" :disabled="busy" @click="entry.directory ? openFolder(join(folder, entry.name)) : showActions(entry)">
            <span class="file-icon" :class="{ folder: entry.directory }" aria-hidden="true" />
            <span class="file-name">{{ entry.name }}</span>
            <span v-if="!entry.directory && formatSize(entry.size)" class="file-size">{{ formatSize(entry.size) }}</span>
          </button>
          <button class="secondary file-menu" type="button" :aria-label="`Действия с ${entry.name}`" :disabled="busy" @click="showActions(entry)">⋯</button>
        </li>
      </ul>
    </div>

    <dialog ref="modal" class="sheet file-dialog" aria-labelledby="file-action-heading" @cancel="busy && $event.preventDefault()">
      <header>
        <div>
          <h2 id="file-action-heading">{{ actionTitle }}</h2>
          <p>{{ selected?.name }}</p>
        </div>
        <button class="secondary close-button" type="button" aria-label="Закрыть" :disabled="busy" @click="closeActions">×</button>
      </header>

      <div v-if="operation === 'menu'" class="action-menu">
        <button v-if="selected && !selected.directory" class="secondary" type="button" :disabled="busy" @click="download">Скачать на телефон</button>
        <button class="secondary" type="button" :disabled="busy" @click="showRename">Переименовать</button>
        <button class="secondary" type="button" :disabled="busy" @click="showMove">Переместить</button>
        <button class="secondary danger" type="button" :disabled="busy" @click="showDelete">Удалить</button>
      </div>

      <form v-else class="fields" @submit.prevent="apply">
        <label v-if="operation === 'rename'">Новое имя
          <input v-model="newName" required :disabled="busy">
        </label>
        <template v-else-if="operation === 'move'">
          <label>Накопитель назначения
            <select v-model="targetVolume" :disabled="busy" @change="openTarget('')">
              <option v-for="item in volumes" :key="item.id" :value="item.id">{{ item.label }}</option>
            </select>
          </label>
          <nav class="crumbs target-crumbs" aria-label="Папка назначения">
            <template v-for="(crumb, index) in targetCrumbs" :key="crumb.path">
              <span v-if="index" aria-hidden="true">/</span>
              <span v-if="index === targetCrumbs.length - 1" aria-current="location">{{ crumb.label }}</span>
              <button v-else type="button" :disabled="busy" @click="openTarget(crumb.path)">{{ crumb.label }}</button>
            </template>
          </nav>
          <div class="folder-picker">
            <p v-if="targetLoading" role="status">Загружаем папки…</p>
            <template v-else-if="targetError">
              <p class="notice error" role="alert">{{ targetError }}</p>
              <button class="secondary" type="button" :disabled="busy" @click="openTarget(targetFolder)">Повторить</button>
            </template>
            <p v-else-if="!targetEntries.length">Вложенных папок нет.</p>
            <button v-for="entry in targetEntries" :key="entry.name" class="secondary" type="button" :disabled="busy" @click="openTarget(join(targetFolder, entry.name))">{{ entry.name }}</button>
          </div>
        </template>
        <p v-else>{{ selected?.directory ? 'Папка и всё её содержимое будут удалены.' : 'Файл будет удалён.' }}</p>
        <div class="action-footer">
          <button class="secondary" type="button" :disabled="busy" @click="closeActions">Отмена</button>
          <button class="primary" :class="{ 'danger-primary': operation === 'delete' }" type="submit"
            :disabled="busy || (operation === 'move' && (sameDestination || targetLoading || !!targetError))">
            {{ operation === 'move' ? 'Переместить сюда' : operation === 'rename' ? 'Сохранить имя' : 'Удалить' }}
          </button>
        </div>
      </form>

      <p v-if="busy" class="notice" role="status">Операция выполняется…</p>
      <p v-if="actionError" class="notice error" role="alert">{{ actionError }}</p>
    </dialog>
  </section>
</template>

<style scoped>
.files-hero { background: linear-gradient(120deg, #eae2ff, #d9cff8); }
.hero-folder { flex: 0 0 58px; height: 45px; margin-right: 10px; border: 3px solid #6b50c6; border-radius: 8px; background: #f2ebff; transform: rotate(-9deg); }
.hero-folder::before { content: ''; position: absolute; width: 23px; height: 8px; top: -9px; left: -3px; border: 3px solid #6b50c6; border-bottom: 0; border-radius: 6px 6px 0 0; background: #d7cdf8; }
.file-panel, .file-list { display: grid; gap: 8px; }
.file-panel { margin-top: 16px; }
.file-tools { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; gap: 10px; }
.volume-label { display: grid; gap: 5px; font-size: .82rem; font-weight: 650; }
.tool-buttons, .action-footer { display: flex; flex-wrap: wrap; gap: 7px; }
.crumbs { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 7px 2px; color: #665c79; font-size: .84rem; overflow-wrap: anywhere; }
.crumbs button { padding: 5px 0; border: 0; background: transparent; color: #5138aa; font-weight: 650; text-align: left; overflow-wrap: anywhere; }
.crumbs [aria-current] { color: #24213b; font-weight: 650; }
.file-filter { width: 100%; }
.file-list { margin: 0; padding: 0; list-style: none; }
.file-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 6px; min-height: 53px; padding: 4px 7px; align-items: center; border: 1px solid #e8e0f0; border-radius: 11px; background: #fff; }
.file-item { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; width: 100%; min-width: 0; gap: 10px; align-items: center; min-height: 42px; padding: 5px; background: transparent; border: 0; text-align: left; color: #2b2243; }
.file-name { overflow-wrap: anywhere; font-size: .88rem; font-weight: 650; }
.file-size { font-size: .73rem; white-space: nowrap; color: #685e7b; }
.file-menu { min-width: 40px; padding: 4px; font-size: 1.15rem; }
.file-icon { display: block; position: relative; width: 16px; height: 21px; border: 1.5px solid #785ed1; border-radius: 3px; background: #f0e9ff; }
.file-icon.folder { width: 20px; height: 15px; background: #e6dcfc; }
.file-icon.folder::before { content: ''; position: absolute; width: 8px; height: 4px; left: -1.5px; top: -5px; border: 1.5px solid #785ed1; border-bottom: 0; border-radius: 3px 3px 0 0; background: #e6dcfc; }
.file-dialog { max-width: calc(100vw - 24px); color: inherit; margin: auto; }
.file-dialog::backdrop { background: #28224268; }
.file-dialog header p { overflow-wrap: anywhere; }
.close-button { min-width: 42px; font-size: 1.1rem; }
.action-menu { display: grid; gap: 8px; }
.action-footer { justify-content: flex-end; }
.danger { color: #973a3b; background: #fff3f2; border-color: #f4d5d5; }
.danger-primary { color: #fff; background: #a13c3f; border-color: #a13c3f; }
@media (max-width: 540px) {
  .file-tools { grid-template-columns: minmax(0, 1fr); align-items: start; }
  .tool-buttons button { flex: 1; }
  .file-item { gap: 7px; }
}
</style>
