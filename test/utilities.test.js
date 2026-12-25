import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import utilityCommands, {
  calculateCalendarAge,
  calculateCountdown,
  convertUnit
} from "../commands/utilities.js";

const byName = new Map(utilityCommands.map(command => [command.name, command]));

async function run(name, args = "") {
  const replies = [];
  const command = byName.get(name);
  assert.ok(command, "command is registered: " + name);
  await command.run({
    args,
    config: { prefix: "!" },
    reply: async value => replies.push(String(value))
  });
  return replies.join("\n");
}

test("the utilities module exports exactly 15 unique public commands", () => {
  assert.equal(utilityCommands.length, 15);
  assert.equal(new Set(utilityCommands.map(command => command.name)).size, 15);
  assert.ok(utilityCommands.every(command => command.category === "Utilities"));
});

test("calendar age handles years, months and days and rejects future dates", () => {
  assert.deepEqual(
    calculateCalendarAge(new Date("2000-05-20T00:00:00.000Z"), new Date("2026-12-25T00:00:00.000Z")),
    { years: 26, months: 7, days: 5 }
  );
  assert.throws(
    () => calculateCalendarAge(new Date("2030-01-01T00:00:00.000Z"), new Date("2026-12-25T00:00:00.000Z")),
    /future/
  );
});

test("countdown splits a date difference into days, hours, minutes and seconds", () => {
  assert.deepEqual(
    calculateCountdown("2026-12-26", new Date("2026-12-25T12:00:00.000Z")),
    { past: false, days: 0, hours: 12, minutes: 0, seconds: 0 }
  );
});

test("unit converter supports common measures and temperature", () => {
  assert.ok(Math.abs(convertUnit(10, "km", "mi").value - 6.21371192) < 0.000001);
  assert.equal(convertUnit(0, "celsius", "f").value, 32);
  assert.equal(convertUnit(1, "kg", "g").value, 1000);
  assert.throws(() => convertUnit(1, "km", "kg"), /different measurement categories/);
  assert.throws(() => convertUnit(-1, "k", "c"), /below zero/);
});

test("age and countdown commands validate their date arguments", async () => {
  await assert.rejects(() => run("age", "tomorrow"), /YYYY-MM-DD/);
  await assert.rejects(() => run("age", "2026-02-30"), /valid calendar date/);
  await assert.rejects(() => run("countdown", ""), /Usage/);
});

test("unit command formats a conversion result", async () => {
  const result = await run("unit", "10 km to mi");
  assert.match(result, /6\.21371192 MI/);
});

test("timezone command validates IANA time zone names", async () => {
  const result = await run("timezone", "Africa/Lagos");
  assert.match(result, /Africa\/Lagos/);
  await assert.rejects(() => run("timezone", "Not/ARealZone"), /Unknown time zone/);
});

test("password command creates requested length with all character classes", async () => {
  const result = await run("password", "32");
  const password = result.split("\n")[2];
  assert.equal(password.length, 32);
  assert.match(password, /[A-Z]/);
  assert.match(password, /[a-z]/);
  assert.match(password, /[2-9]/);
  assert.match(password, /[!@#$%^&*_\-+=]/);
  await assert.rejects(() => run("password", "7"), /8–64/);
});

test("UUID command returns a valid RFC 4122 version 4 UUID", async () => {
  const result = await run("uuid");
  assert.match(result, /[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i);
});

test("JSON command formats, minifies and rejects invalid JSON", async () => {
  const pretty = await run("json", 'format {"name":"FEI","active":true}');
  assert.match(pretty, /"name": "FEI"/);
  assert.match(pretty, /"active": true/);
  const minified = await run("json", 'minify {"name":"FEI"}');
  assert.match(minified, /{"name":"FEI"}/);
  await assert.rejects(() => run("json", "{bad json"), /Invalid JSON/);
});

test("Base64 command round-trips UTF-8 text and rejects malformed input", async () => {
  const encoded = await run("base64", "encode FEI XMD");
  assert.match(encoded, /RkVJIFhNRA==/);
  const decoded = await run("base64", "decode RkVJIFhNRA==");
  assert.match(decoded, /FEI XMD/);
  await assert.rejects(() => run("base64", "decode !!!"), /valid standard Base64/);
});

test("DNS command validates a hostname before asking the system resolver", async () => {
  await assert.rejects(() => run("dns", "not a domain"), /Usage/);
});

test("text statistics count Unicode characters, words and lines", async () => {
  const result = await run("textstats", "Hi FEI\nXMD");
  assert.match(result, /Characters: \*10\*/);
  assert.match(result, /Words: \*3\*/);
  assert.match(result, /Lines: \*2\*/);
});

test("hash command returns the expected SHA-256 digest", async () => {
  const result = await run("hash", "FEI");
  assert.match(result, new RegExp(createHash("sha256").update("FEI").digest("hex")));
  const sha512 = await run("hash", "sha512 FEI");
  assert.match(sha512, new RegExp(createHash("sha512").update("FEI").digest("hex")));
});

test("reverse and case commands preserve Unicode and transform text", async () => {
  assert.match(await run("reverse", "A👋B"), /B👋A/);
  assert.match(await run("case", "title hello WORLD"), /Hello World/);
  assert.match(await run("case", "sentence hello. how ARE you? fine."), /Hello\. How are you\? Fine\./);
  await assert.rejects(() => run("case", "unknown hello"), /Modes/);
});

test("binary command round-trips UTF-8 and validates complete bytes", async () => {
  const encoded = await run("binary", "encode FEI");
  assert.match(encoded, /01000110 01000101 01001001/);
  const decoded = await run("binary", "decode 01000110 01000101 01001001");
  assert.match(decoded, /FEI/);
  await assert.rejects(() => run("binary", "decode 101"), /8-bit groups/);
});

test("URL parser extracts URL components without making a request", async () => {
  const result = await run("urlparse", "https://example.com:8443/path?a=1&b=two#section");
  assert.match(result, /Protocol: https:/);
  assert.match(result, /Host: example\.com/);
  assert.match(result, /Port: 8443/);
  assert.match(result, /a = 1/);
  assert.match(result, /Fragment: #section/);
  await assert.rejects(() => run("urlparse", "javascript:alert(1)"), /Only HTTP and HTTPS/);
  await assert.rejects(() => run("urlparse", "https://user:pass@example.com"), /embedded credentials/);
});
