// asu.ru блокирует зарубежные IP (в том числе Cloudflare), поэтому Worker сам АГУ не запрашивает.
// Расписание скачивает устройство с российским IP (телефон/Команды iOS) и отправляет сюда POST-ом.
// Worker хранит последнюю копию в KV и отдаёт её по GET.
const KEY = "timetable.ics";
const TEXT = { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" };

async function handle(request, env) {
  if (request.method === "POST" || request.method === "PUT") {
    const token = request.headers.get("X-Push-Token") || new URL(request.url).searchParams.get("token");
    if (!env.PUSH_TOKEN || token !== env.PUSH_TOKEN) return new Response("Forbidden", { status: 403, headers: TEXT });
    const body = await request.text();
    if (!body.includes("BEGIN:VCALENDAR")) return new Response("Это не ICS-календарь", { status: 400, headers: TEXT });
    await env.TIMETABLE.put(KEY, body, { metadata: { savedAt: Date.now() } });
    return new Response("OK", { status: 200, headers: TEXT });
  }
  if (request.method === "GET" || request.method === "HEAD") {
    const { value, metadata } = await env.TIMETABLE.getWithMetadata(KEY);
    if (!value) return new Response("Расписание ещё не загружено на сервер", { status: 404, headers: TEXT });
    return new Response(request.method === "HEAD" ? null : value, {
      status: 200,
      headers: { "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "no-store", "X-Saved-At": String(metadata?.savedAt || "") }
    });
  }
  return new Response("Method Not Allowed", { status: 405, headers: { ...TEXT, Allow: "GET, HEAD, POST, PUT" } });
}

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname === "/api/timetable") return handle(request, env);
    return env.ASSETS.fetch(request);
  }
};
