
export async function onRequest(context) {
    const timetableUrl =
        "https://asu.ru/timetable/students/16/2129441653?file=2129441653.ics";

    try {
        const response = await fetch(timetableUrl, {
            method: "GET",
            headers: {
                "User-Agent": "Mozilla/5.0",
                "Accept": "text/calendar,text/plain,*/*"
            },
            cf: {
                cacheTtl: 300,
                cacheEverything: true
            }
        });

        if (!response.ok) {
            return new Response(
                `Ошибка получения расписания: ${response.status}`,
                { status: 502 }
            );
        }

        const calendar = await response.text();

        if (!calendar.includes("BEGIN:VCALENDAR")) {
            return new Response(
                "Сайт АГУ вернул данные в неизвестном формате",
                { status: 502 }
            );
        }

        return new Response(calendar, {
            headers: {
                "Content-Type": "text/calendar; charset=utf-8",
                "Cache-Control": "public, max-age=300"
            }
        });

    } catch (error) {
        return new Response(
            "Ошибка прокси: " + error.message,
            { status: 502 }
        );
    }
}
