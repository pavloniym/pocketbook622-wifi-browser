# PocketBook 622 Wi‑Fi

Передавайте книги и управляйте файлами на **PocketBook Touch 622** по локальной сети. Ридер показывает адрес файлового менеджера, а Android-приложение позволяет найти книгу в каталоге и отправить её на ридер.

## Скачать

| Компонент | Файл |
| --- | --- |
| PocketBook Touch 622 | [PocketBook-622-WiFi.zip](https://github.com/pavloniym/pocketbook622-wifi-browser/releases/latest/download/PocketBook-622-WiFi.zip) |
| Android | [PocketBook-WiFi-Android.apk](https://github.com/pavloniym/pocketbook622-wifi-browser/releases/latest/download/PocketBook-WiFi-Android.apk) |

## Быстрый старт

1. Распакуйте архив и скопируйте `applications/PocketBook-WiFi.app` в папку `applications` внутренней памяти PocketBook по USB. Извлеките тома и отключите кабель.
2. Запустите **PocketBook-WiFi** из меню приложений ридера. Он включит Wi‑Fi для сохранённого сетевого профиля и покажет адрес, например `http://192.168.1.42:8080`.
3. Откройте показанный адрес в браузере устройства в той же сети. В Android-приложении введите этот адрес в **Настройки → PocketBook**.

**В браузере** доступны внутренняя память и microSD, навигация по папкам, фильтр, загрузка, скачивание, переименование, перемещение и удаление. **На Android** дополнительно доступны поиск книг и авторов, карточки авторов и серий и отправка книг в FB2.ZIP, EPUB или MOBI, если выбранный формат доступен. Папку и имя файла можно изменить перед отправкой.

## Как это работает

- [`reader/`](reader/) — приложение InkView для PocketBook, локальный HTTP-сервер и веб-интерфейс.
- [`mobile/`](mobile/) — клиент на Nuxt 4 и Capacitor. Каталоги запрашивает телефон, книга передаётся по Wi‑Fi напрямую на PocketBook.
- [`reader/README.md`](reader/README.md) и [`mobile/README.md`](mobile/README.md) содержат команды сборки и требования к окружению.

Файловый API доступен по HTTP без авторизации. Запускайте его в доверенной локальной сети и закрывайте приложение ридера после передачи. Для поиска на Android нужен доступ к выбранному каталогу. APK из раздела Releases — отладочная сборка.

Разбор выдачи Android использует [flibusta-api](https://github.com/ynhhoJ/flibusta-api). Условия лицензии находятся в [файле сторонней библиотеки](mobile/public/licenses/flibusta-api.txt). Архив для PocketBook включает лицензию CivetWeb.
