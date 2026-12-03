import test from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.js";

const validPayload = {
  message: "Пробег большой, давайте обсудим цену.",
  npc: { name: "Сергей", character: "Спокойный", price: 68000, mood: 100 },
  car: {
    brand: "Lada",
    model: "2109",
    year: 1996,
    mileage: 240000,
    region: "Москва",
    condition: "Хорошее",
    urgent: false,
    bodyChecked: false,
    fullDiagnostic: false,
    knownDefects: []
  },
  history: [{ by: "npc", text: "Слушаю вас." }]
};

function createEnv({ response = "Пробег вижу, давайте по фактам.", allowed = true } = {}) {
  let modelCalls = 0;
  let rateLimitKey = "";
  let modelMessages = [];
  let modelOptions = {};
  return {
    env: {
      ASSETS: { fetch: async () => new Response("static asset") },
      NEGOTIATION_LIMITER: {
        limit: async ({ key }) => {
          rateLimitKey = key;
          return { success: allowed };
        }
      },
      AI: {
        run: async (model, options) => {
          modelCalls += 1;
          assert.equal(model, "@cf/qwen/qwen3.8-27b");
          modelMessages = options.messages;
          modelOptions = options;
          return { response };
        }
      }
    },
    get modelCalls() { return modelCalls; },
    get rateLimitKey() { return rateLimitKey; },
    get modelMessages() { return modelMessages; },
    get modelOptions() { return modelOptions; }
  };
}

function request(body, { origin = "https://game.example", method = "POST", headers = {} } = {}) {
  return new Request("https://game.example/api/negotiate", {
    method,
    headers: { "Content-Type": "application/json", Origin: origin, ...headers },
    body: method === "POST" ? JSON.stringify(body) : undefined
  });
}

function modelContext(messages) {
  const contextLine = messages[0].content.split("\n").find((line) => line.startsWith("Контекст сделки: "));
  assert.ok(contextLine);
  return JSON.parse(contextLine.slice("Контекст сделки: ".length));
}

test("valid negotiation returns bounded dialogue and intent", async () => {
  const mocks = createEnv();
  const response = await worker.fetch(request(validPayload), mocks.env);

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    reply: "Пробег вижу, давайте по фактам.",
    intent: "expert"
  });
  assert.equal(mocks.modelCalls, 1);
  assert.equal(mocks.rateLimitKey, "local-development");
  assert.equal(mocks.modelMessages.at(-1).role, "user");
  assert.equal(mocks.modelMessages.at(-1).content, validPayload.message);
  assert.equal(mocks.modelOptions.reasoning_effort, "low");
  assert.equal(mocks.modelOptions.max_completion_tokens, 512);
  assert.deepEqual(modelContext(mocks.modelMessages).car.inspection, {
    bodyChecked: false,
    fullDiagnostic: false,
    knownDefects: []
  });
});

test("model receives only findings from a completed diagnostic", async () => {
  const mocks = createEnv();
  await worker.fetch(request({
    ...validPayload,
    car: {
      ...validPayload.car,
      bodyChecked: true,
      fullDiagnostic: true,
      knownDefects: ["Есть проблемы с двигателем"]
    }
  }), mocks.env);

  assert.deepEqual(modelContext(mocks.modelMessages).car.inspection, {
    bodyChecked: true,
    fullDiagnostic: true,
    knownDefects: ["Есть проблемы с двигателем"]
  });
});

test("reasoning-only model output is not exposed as a seller reply", async () => {
  const mocks = createEnv({ response: "<think>internal reasoning</think>" });
  const response = await worker.fetch(request(validPayload), mocks.env);

  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /не отвечает/i);
});

test("invalid payload is rejected before calling the model", async () => {
  const mocks = createEnv();
  const response = await worker.fetch(request({ ...validPayload, message: " " }), mocks.env);

  assert.equal(response.status, 400);
  assert.equal(mocks.modelCalls, 0);
});

test("cross-origin requests are rejected", async () => {
  const mocks = createEnv();
  const response = await worker.fetch(request(validPayload, { origin: "https://attacker.example" }), mocks.env);

  assert.equal(response.status, 403);
  assert.equal(mocks.modelCalls, 0);
});

test("local loopback origins tolerate a development proxy scheme rewrite", async () => {
  const mocks = createEnv();
  const response = await worker.fetch(new Request("https://127.0.0.1:8787/api/negotiate", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Host: "127.0.0.1:8787",
      Origin: "http://localhost:8787"
    },
    body: "{}"
  }), mocks.env);

  assert.equal(response.status, 400);
  assert.equal(mocks.modelCalls, 0);
});

test("local game can call its workers.dev API during development", async () => {
  const mocks = createEnv();
  const response = await worker.fetch(new Request("https://perekup-market.perekup-market.workers.dev/api/negotiate", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "http://127.0.0.1:8787"
    },
    body: "{}"
  }), mocks.env);

  assert.equal(response.status, 400);
  assert.equal(mocks.modelCalls, 0);
});

test("rate-limited requests do not call the model", async () => {
  const mocks = createEnv({ allowed: false });
  const response = await worker.fetch(request(validPayload), mocks.env);

  assert.equal(response.status, 429);
  assert.equal(mocks.modelCalls, 0);
});

test("empty model output returns an explicit server error", async () => {
  const mocks = createEnv({ response: "  " });
  const response = await worker.fetch(request(validPayload), mocks.env);

  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /не отвечает/i);
});

test("game intent is inferred from the player's message, not model output", async () => {
  const mocks = createEnv({ response: '{"reply":"Посмотрим.","intent":"set-price-to-zero"}' });
  const response = await worker.fetch(request({
    ...validPayload,
    message: "Давай за 40 000 заберу."
  }), mocks.env);

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { reply: "Посмотрим.", intent: "budget" });
});
