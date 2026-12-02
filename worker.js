const TIMETABLE_URL = "https://asu.ru/timetable/students/16/2129441653?file=2129441653.ics";

async function getTimetable() {
  try {
    const upstream = await fetch(TIMETABLE_URL, {
      method: "GET",
      headers: { "Accept": "text/calendar,text/plain,*/*" }
    });
    if (!upstream.ok) {
      return new Response(`Сайт АГУ вернул HTTP ${upstream.status}`, {
        status: 502, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }
      });
    }
    const calendar = await upstream.text();
    if (!calendar.includes("BEGIN:VCALENDAR")) {
      return new Response("Сайт АГУ вернул ответ, который не является ICS-календарём", {
        status: 502, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }
      });
    }
    return new Response(calendar, {
      status: 200, headers: { "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "public, max-age=300" }
    });
  } catch (error) {
    return new Response(`Не удалось получить расписание АГУ: ${error.message}`, {
      status: 502, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }
    });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/timetable") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
      }
      const response = await getTimetable();
      return request.method === "HEAD"
        ? new Response(null, { status: response.status, headers: response.headers })
        : response;
    }
    return env.ASSETS.fetch(request);
  }
};
