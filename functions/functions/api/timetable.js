export async function onRequest() {
    const timetableUrl =
        "https://asu.ru/timetable/students/16/2129441653?file=2129441653.ics";

    try {
        const upstream = await fetch(timetableUrl, {
            method: "GET",
            headers: {
                "User-Agent": "Mozilla/5.0",
                "Accept": "text/calendar,text/plain,*/*"
            }
        });

        if (!upstream.ok) {
            return new Response(`Сайт АГУ вернул HTTP ${upstream.status}`, {
                status: 502,
                headers: { "Cache-Control": "no-store" }
            });
        }

        const calendar = await upstream.text();
        if (!calendar.includes("BEGIN:VCALENDAR")) {
            return new Response(
                "Сайт АГУ вернул ответ, который не является ICS-календарём",
                { status: 502, headers: { "Cache-Control": "no-store" } }
            );
        }

        return new Response(calendar, {
            status: 200,
            headers: {
                "Content-Type": "text/calendar; charset=utf-8",
                "Cache-Control": "public, max-age=300"
            }
        });
    } catch (error) {
        return new Response(`Не удалось получить расписание АГУ: ${error.message}`, {
            status: 502,
            headers: { "Cache-Control": "no-store" }
        });
    }
}
