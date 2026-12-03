import test from "node:test";
import assert from "node:assert/strict";
import handler from "./negotiate.js";

function createResponse() {
  const headers = new Map();
  return {
    headers,
    statusCode: 200,
    body: "",
    setHeader(name, value) {
      headers.set(name.toLowerCase(), value);
    },
    end(body) {
      this.body = body;
    }
  };
}

test("relay forwards the request and returns the Worker response", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "https://perekup-market.perekup-market.workers.dev/api/negotiate");
    assert.equal(options.method, "POST");
    assert.deepEqual(options.headers, { "Content-Type": "application/json" });
    assert.deepEqual(JSON.parse(options.body), { message: "Торг" });
    return new Response('{"reply":"Обсудим."}', {
      status: 200,
      headers: { "Content-Type": "application/json" }
    });
  };

  const response = createResponse();
  await handler({
    method: "POST",
    body: { message: "Торг" },
    headers: {}
  }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(JSON.parse(response.body), { reply: "Обсудим." });
});

test("relay rejects oversized requests before contacting the Worker", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  globalThis.fetch = async () => {
    throw new Error("The Worker must not be called for oversized payloads");
  };

  const response = createResponse();
  await handler({ method: "POST", body: { message: "x".repeat(7000) }, headers: {} }, response);

  assert.equal(response.statusCode, 413);
  assert.match(JSON.parse(response.body).error, /слишком большое/i);
});
