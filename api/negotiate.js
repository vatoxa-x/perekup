const UPSTREAM_URL = "https://perekup-market.perekup-market.workers.dev/api/negotiate";
const MAX_BODY_BYTES = 6000;

export default async function handler(request, response) {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    response.statusCode = 405;
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.end(JSON.stringify({ error: "Используйте POST для отправки сообщения." }));
    return;
  }

  const body = request.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    response.statusCode = 400;
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.end(JSON.stringify({ error: "Ожидается JSON-запрос." }));
    return;
  }

  const rawBody = JSON.stringify(body);
  if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
    response.statusCode = 413;
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.end(JSON.stringify({ error: "Сообщение слишком большое." }));
    return;
  }

  try {
    const upstream = await fetch(UPSTREAM_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: rawBody,
      signal: AbortSignal.timeout(25000)
    });
    const responseBody = await upstream.text();

    response.statusCode = upstream.status;
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Content-Type", upstream.headers.get("Content-Type") || "application/json; charset=utf-8");
    response.end(responseBody);
  } catch (error) {
    console.error("AI negotiation relay failed:", error);
    response.statusCode = 502;
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.end(JSON.stringify({ error: "Сервер переговоров временно недоступен." }));
  }
}
