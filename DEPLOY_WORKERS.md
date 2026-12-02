# Развёртывание AsuPlanner на Cloudflare Workers

Эта версия предназначена для обычного Cloudflare Worker со Static Assets, а не для Cloudflare Pages.

- `worker.js` — API-прокси расписания и обработчик запросов.
- `wrangler.toml` — конфигурация Wrangler.
- `public/` — статические файлы PWA.

## Деплой через Wrangler
В корне проекта выполните:

```bash
npx wrangler login
npx wrangler deploy
```

Если уже авторизованы, достаточно `npx wrangler deploy`. Имя `asuplanner` в `wrangler.toml` должно совпадать с именем Worker.

Для Git-интеграции укажите корень репозитория как Root directory, а Deploy command — `npx wrangler deploy`. Не используйте `wrangler pages deploy`. Build command можно оставить пустой.

После деплоя проверьте `https://asuplanner.bukrejvalun.workers.dev/api/timetable`. Успех — ответ начинается с `BEGIN:VCALENDAR`. HTTP 502 означает, что Worker запущен, но источник не отдал корректный ICS.
