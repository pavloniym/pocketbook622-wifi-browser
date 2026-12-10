export default defineNuxtConfig({
  ssr: false,
  devtools: { enabled: false },
  css: ['~/assets/main.css', '~/assets/catalog.css'],
  app: {
    head: {
      title: 'PocketBook · Поиск книг',
      htmlAttrs: { lang: 'ru' },
      meta: [
        { name: 'theme-color', content: '#f5f2fb' },
        { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
      ],
    },
  },
})
