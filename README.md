<div align="center">

# 📚 PocketBook 622 Wi‑Fi

**Файловый менеджер для PocketBook Touch 622 и приложение для Android.**

Управляйте файлами ридера с телефона или компьютера. Ищите книги и авторов в Android-приложении и отправляйте книги на PocketBook по Wi‑Fi.

[![Релиз](https://img.shields.io/github/v/release/pavloniym/pocketbook622-wifi-browser?label=release)](https://github.com/pavloniym/pocketbook622-wifi-browser/releases/latest)
![PocketBook 622](https://img.shields.io/badge/PocketBook-Touch%20622-6045ce)
![Nuxt 4](https://img.shields.io/badge/Nuxt-4-00DC82?logo=nuxt&logoColor=white)
![Capacitor 8](https://img.shields.io/badge/Capacitor-8-119EFF?logo=capacitor&logoColor=white)

[Скачать](#скачать) · [Быстрый старт](#быстрый-старт) · [Сборка](#сборка)

</div>

---

## Интерфейс

<table>
<tr>
<th>Файлы на PocketBook</th>
<th>Поиск в Android</th>
</tr>
<tr>
<td valign="top"><img src="docs/screenshots/reader.png" width="640" alt="Веб-файловый менеджер PocketBook с открытой папкой Классика"></td>
<td valign="top"><img src="docs/screenshots/android.png" width="250" alt="Экран Android-приложения с результатами поиска книг Пушкина"></td>
</tr>
</table>

Скриншоты сделаны в локальном предпросмотре с демонстрационными данными.

## Скачать

| Компонент | Файл |
| --- | --- |
| PocketBook Touch 622 | [PocketBook-622-WiFi.zip](https://github.com/pavloniym/pocketbook622-wifi-browser/releases/latest/download/PocketBook-622-WiFi.zip) |
| Android | [PocketBook-WiFi-Android.apk](https://github.com/pavloniym/pocketbook622-wifi-browser/releases/latest/download/PocketBook-WiFi-Android.apk) |

## Быстрый старт

1. Распакуйте архив и скопируйте `applications/PocketBook-WiFi.app` в папку `applications` внутренней памяти PocketBook по USB. Извлеките тома и отключите кабель.
2. Запустите **PocketBook-WiFi** из меню приложений ридера. Он включит Wi‑Fi для сохранённого сетевого профиля и покажет адрес, например `http://192.168.1.42:8080`.
3. Откройте показанный адрес в браузере устройства в той же сети. В Android-приложении введите этот адрес в **Настройки → PocketBook**.

**В браузере** доступны внутренняя память и microSD, навигация по папкам, фильтр, загрузка, скачивание, переименование, перемещение и удаление. **На Android** дополнительно доступны поиск книг и авторов, карточки авторов и циклов, избранное и отправка книг в FB2, EPUB или MOBI, если выбранный формат доступен. Приложение автоматически извлекает FB2 из ZIP перед отправкой. Папку и имя файла можно изменить перед отправкой.

## Структура репозитория

| Каталог | Назначение | Технологии |
| --- | --- | --- |
| [`reader/`](reader/) | Приложение ридера, локальный HTTP API и веб-интерфейс | C, InkView, CivetWeb |
| [`mobile/`](mobile/) | Поиск и передача книг с Android | Nuxt 4, Vue 3, TypeScript, Capacitor 8, Java |

Каталоги запрашивает телефон. Книга передаётся по Wi‑Fi напрямую на PocketBook.

## Сборка

| Компонент | Команды из корня | Требования |
| --- | --- | --- |
| PocketBook | `make -C reader pocketbook` | Make, Python 3, Git, curl, zip и Docker с поддержкой Linux i386 |
| Android | `cd mobile`, затем `pnpm install --frozen-lockfile` и `pnpm android:apk` | Node.js 22+, pnpm, JDK 21, Android SDK 36 |

Подробнее в [инструкции для ридера](reader/README.md) и [инструкции для Android](mobile/README.md).

## Доступ и лицензии

Файловый API доступен по HTTP без авторизации. Запускайте его в доверенной локальной сети и закрывайте приложение ридера после передачи. Для поиска на Android нужен доступ к выбранному каталогу. APK из раздела Releases — отладочная сборка.

Разбор выдачи Android использует [flibusta-api](https://github.com/ynhhoJ/flibusta-api). Условия лицензии находятся в [файле сторонней библиотеки](mobile/public/licenses/flibusta-api.txt). Архив для PocketBook включает лицензию CivetWeb.
