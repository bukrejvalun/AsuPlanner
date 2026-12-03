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

## asu.ru блокирует Cloudflare (ошибка 522)
Worker больше не обращается к АГУ. Расписание скачивает устройство с российским IP и отправляет в Worker.

1. `npx wrangler kv namespace create TIMETABLE` — id вставить в `wrangler.toml`.
2. `npx wrangler secret put PUSH_TOKEN` — придумайте длинный случайный токен.
3. `npx wrangler deploy`.
4. Загрузка расписания (с iPhone, Команды → «Получить содержимое URL»):
   - Действие 1: GET `https://asu.ru/timetable/students/16/2129441653?file=2129441653.ics`
   - Действие 2: POST `https://asuplanner.bukrejvalun.workers.dev/api/timetable`, заголовок `X-Push-Token: <токен>`, тело запроса — Файл (результат действия 1).
   - Автоматизация: запускать каждое утро.
5. Приложение сначала пробует скачать ICS с АГУ напрямую из браузера (если сайт разрешает CORS), затем берёт копию с сервера, затем копию из браузера.
