import test from "node:test";
import assert from "node:assert/strict";

import {
  extractApiText,
  requestNabeesJson,
  requestExternalJson,
  unicodeBox,
  withPoweredFooter,
  validateHttpsUrl,
  validateHttpUrl,
  safeFileName
} from "../lib/api-client.js";

test("extracts text from common AI response shapes", () => {
  assert.equal(extractApiText({ response: "hello" }), "hello");
  assert.equal(extractApiText({ data: { answer: "world" } }), "world");
  assert.equal(extractApiText({ result: "done" }), "done");
});

test("formats WhatsApp output and appends the Benfei Tech footer", () => {
  const boxed = unicodeBox("AI RESULT", "A useful answer.", { footer: false });
  assert.ok(boxed.includes("AI RESULT"));
  assert.ok(boxed.includes("A useful answer."));
  assert.ok(withPoweredFooter(boxed).includes("ᴘᴏᴡᴇʀᴇᴅ ʙʏ ʙᴇɴꜰᴇɪ ᴛᴇᴄʜ"));
});

test("validates HTTPS download URLs and blocks unsafe protocols", () => {
  assert.equal(validateHttpsUrl("https://cdn.example.com/audio.mp3"), "https://cdn.example.com/audio.mp3");
  assert.throws(() => validateHttpsUrl("http://cdn.example.com/audio.mp3"), /unsupported/);
  assert.throws(() => validateHttpsUrl("https://user:pass@cdn.example.com/audio.mp3"), /unsupported/);
});

test("validates public HTTP URLs and rejects local/private addresses", () => {
  assert.equal(validateHttpUrl("https://example.com/video"), "https://example.com/video");
  assert.throws(() => validateHttpUrl("http://127.0.0.1/private"), /public/);
  assert.throws(() => validateHttpUrl("http://localhost/private"), /public/);
});

test("sanitizes download filenames", () => {
  assert.equal(safeFileName("../hello: world?.mp3"), "..hello world.mp3");
});

test("rejects an empty text response", () => {
  assert.throws(() => extractApiText({ data: {} }), /text response/);
});


test("Nabees requests include the default API key and Benfei AI host is allowed", async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.NABEES_API_KEY;
  const requestedUrls = [];

  globalThis.fetch = async input => {
    requestedUrls.push(new URL(input));
    return new Response(JSON.stringify({ response: "OK" }), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  };

  try {
    delete process.env.NABEES_API_KEY;
    const payload = await requestNabeesJson("ai/gpt5-luna", { q: "hello" });
    assert.equal(payload.response, "OK");
    assert.equal(requestedUrls[0].hostname, "apis.nabeestech.com");
    assert.equal(requestedUrls[0].pathname, "/api/v1/ai/gpt5-luna");
    assert.equal(requestedUrls[0].searchParams.get("apikey"), "nabeestech");
    assert.equal(requestedUrls[0].searchParams.get("q"), "hello");

    await requestExternalJson("https://www.benfeitech.com/api/chat", { prompt: "hello" });
    assert.equal(requestedUrls[1].hostname, "www.benfeitech.com");
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.NABEES_API_KEY;
    else process.env.NABEES_API_KEY = originalKey;
  }
});
