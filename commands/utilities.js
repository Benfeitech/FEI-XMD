import { createHash, randomInt, randomUUID } from "node:crypto";
import { Resolver } from "node:dns/promises";
import { domainToASCII } from "node:url";

const PREFIX_FALLBACK = ".";
const PASSWORD_GROUPS = [
  "ABCDEFGHJKLMNPQRSTUVWXYZ",
  "abcdefghijkmnopqrstuvwxyz",
  "23456789",
  "!@#$%^&*_-+="
];
const PASSWORD_CHARACTERS = PASSWORD_GROUPS.join("");

function argsOf(ctx) {
  return String(ctx.args || "").trim();
}

function prefixOf(ctx) {
  return String(ctx.config?.prefix || PREFIX_FALLBACK);
}

function parseIsoDate(value, label = "date") {
  const match = String(value || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) throw new Error("Use " + label + " in YYYY-MM-DD format.");
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new Error("That " + label + " is not a valid calendar date.");
  }
  return date;
}

export function calculateCalendarAge(birthDate, today = new Date()) {
  const birth = birthDate instanceof Date ? birthDate : parseIsoDate(birthDate, "date of birth");
  const current = new Date(Date.UTC(
    today.getUTCFullYear(),
    today.getUTCMonth(),
    today.getUTCDate()
  ));

  let years = current.getUTCFullYear() - birth.getUTCFullYear();
  let months = current.getUTCMonth() - birth.getUTCMonth();
  let days = current.getUTCDate() - birth.getUTCDate();

  if (days < 0) {
    const previousMonthDays = new Date(Date.UTC(
      current.getUTCFullYear(),
      current.getUTCMonth(),
      0
    )).getUTCDate();
    days += previousMonthDays;
    months -= 1;
  }
  if (months < 0) {
    months += 12;
    years -= 1;
  }
  if (years < 0) throw new Error("The date of birth cannot be in the future.");
  return { years, months, days };
}

export function calculateCountdown(targetDate, now = new Date()) {
  const target = targetDate instanceof Date ? targetDate : parseIsoDate(targetDate, "target date");
  const difference = target.getTime() - now.getTime();
  const totalSeconds = Math.floor(Math.abs(difference) / 1000);
  return {
    past: difference < 0,
    days: Math.floor(totalSeconds / 86400),
    hours: Math.floor((totalSeconds % 86400) / 3600),
    minutes: Math.floor((totalSeconds % 3600) / 60),
    seconds: totalSeconds % 60
  };
}

const UNIT_DEFINITIONS = Object.freeze({
  mm: { family: "length", factor: 0.001, aliases: ["millimeter", "millimeters", "millimetre", "millimetres"] },
  cm: { family: "length", factor: 0.01, aliases: ["centimeter", "centimeters", "centimetre", "centimetres"] },
  m: { family: "length", factor: 1, aliases: ["meter", "meters", "metre", "metres"] },
  km: { family: "length", factor: 1000, aliases: ["kilometer", "kilometers", "kilometre", "kilometres"] },
  in: { family: "length", factor: 0.0254, aliases: ["inch", "inches"] },
  ft: { family: "length", factor: 0.3048, aliases: ["foot", "feet"] },
  yd: { family: "length", factor: 0.9144, aliases: ["yard", "yards"] },
  mi: { family: "length", factor: 1609.344, aliases: ["mile", "miles"] },
  mg: { family: "mass", factor: 0.001, aliases: ["milligram", "milligrams"] },
  g: { family: "mass", factor: 1, aliases: ["gram", "grams"] },
  kg: { family: "mass", factor: 1000, aliases: ["kilogram", "kilograms"] },
  oz: { family: "mass", factor: 28.349523125, aliases: ["ounce", "ounces"] },
  lb: { family: "mass", factor: 453.59237, aliases: ["lbs", "pound", "pounds"] },
  ml: { family: "volume", factor: 0.001, aliases: ["milliliter", "milliliters", "millilitre", "millilitres"] },
  l: { family: "volume", factor: 1, aliases: ["liter", "liters", "litre", "litres"] },
  gal: { family: "volume", factor: 3.785411784, aliases: ["gallon", "gallons"] },
  b: { family: "data", factor: 1, aliases: ["byte", "bytes"] },
  kb: { family: "data", factor: 1000, aliases: ["kilobyte", "kilobytes"] },
  mb: { family: "data", factor: 1000000, aliases: ["megabyte", "megabytes"] },
  gb: { family: "data", factor: 1000000000, aliases: ["gigabyte", "gigabytes"] },
  tb: { family: "data", factor: 1000000000000, aliases: ["terabyte", "terabytes"] }
});

const UNIT_LOOKUP = new Map();
for (const [unit, definition] of Object.entries(UNIT_DEFINITIONS)) {
  UNIT_LOOKUP.set(unit, unit);
  for (const alias of definition.aliases) UNIT_LOOKUP.set(alias, unit);
}
for (const [unit, aliases] of Object.entries({
  c: ["celsius", "centigrade"],
  f: ["fahrenheit"],
  k: ["kelvin"]
})) {
  UNIT_LOOKUP.set(unit, unit);
  for (const alias of aliases) UNIT_LOOKUP.set(alias, unit);
}

export function convertUnit(value, fromInput, toInput) {
  const from = UNIT_LOOKUP.get(String(fromInput || "").toLowerCase());
  const to = UNIT_LOOKUP.get(String(toInput || "").toLowerCase());
  if (!from || !to) throw new Error("Unsupported unit. Use km, mi, m, cm, ft, kg, g, lb, oz, l, ml, gal, B, KB, MB, GB, TB, C, F or K.");

  const amount = Number(value);
  if (!Number.isFinite(amount)) throw new Error("Enter a valid number to convert.");

  const temperature = new Set(["c", "f", "k"]);
  if (temperature.has(from) || temperature.has(to)) {
    if (!temperature.has(from) || !temperature.has(to)) {
      throw new Error("Temperature units can only be converted to other temperature units.");
    }
    if (from === "k" && amount < 0) throw new Error("Kelvin cannot be below zero.");
    const celsius = from === "c" ? amount : from === "f" ? (amount - 32) * 5 / 9 : amount - 273.15;
    const converted = to === "c" ? celsius : to === "f" ? celsius * 9 / 5 + 32 : celsius + 273.15;
    return { value: converted, from, to };
  }

  const source = UNIT_DEFINITIONS[from];
  const destination = UNIT_DEFINITIONS[to];
  if (!source || !destination || source.family !== destination.family) {
    throw new Error("Those units belong to different measurement categories.");
  }
  return { value: amount * source.factor / destination.factor, from, to };
}

function displayNumber(value) {
  return Number.isFinite(value) ? String(Number(value.toFixed(8))) : String(value);
}

function makeCommand(name, description, run, aliases = []) {
  return { name, aliases, category: "Utilities", description, run };
}

const commands = [
  makeCommand("age", "Calculate an age from a date of birth (YYYY-MM-DD).", async ctx => {
    const input = argsOf(ctx);
    if (!input) throw new Error("Usage: " + prefixOf(ctx) + "age YYYY-MM-DD");
    const birth = parseIsoDate(input, "date of birth");
    const age = calculateCalendarAge(birth);
    await ctx.reply("🎂 AGE CALCULATOR\n\nYears: *" + age.years + "*\nMonths: *" + age.months + "*\nDays: *" + age.days + "*");
  }, ["birthdayage"]),

  makeCommand("countdown", "Count the time until or since a date (YYYY-MM-DD).", async ctx => {
    const input = argsOf(ctx);
    if (!input) throw new Error("Usage: " + prefixOf(ctx) + "countdown YYYY-MM-DD");
    const target = parseIsoDate(input, "target date");
    const result = calculateCountdown(target);
    const label = result.past ? "Time since" : "Time remaining";
    await ctx.reply("⏳ COUNTDOWN\n\n" + label + " " + input + ":\n*" +
      result.days + " days, " + result.hours + " hours, " + result.minutes +
      " minutes, " + result.seconds + " seconds*");
  }, ["datecountdown"]),

  makeCommand("unit", "Convert length, mass, volume, temperature and data units.", async ctx => {
    const match = argsOf(ctx).match(/^(-?(?:\d+\.?\d*|\.\d+))\s+([a-z°]+)\s+(?:to|in)\s+([a-z°]+)$/i);
    if (!match) throw new Error("Usage: " + prefixOf(ctx) + "unit 10 km to mi\nExamples: unit 25 c to f | unit 5 kg to lb");
    const result = convertUnit(match[1], match[2], match[3]);
    await ctx.reply("📏 UNIT CONVERTER\n\n" + match[1] + " " + result.from.toUpperCase() +
      " = *" + displayNumber(result.value) + " " + result.to.toUpperCase() + "*");
  }, ["convert"]),

  makeCommand("timezone", "Show the current time or format an ISO time in an IANA time zone.", async ctx => {
    const input = argsOf(ctx);
    if (!input) throw new Error("Usage: " + prefixOf(ctx) + "timezone Africa/Lagos\nOptional: timezone Europe/London 2026-12-25T12:00:00Z");
    const [zone, ...dateParts] = input.split(/\s+/);
    const dateInput = dateParts.join(" ");
    const date = dateInput ? new Date(dateInput) : new Date();
    if (Number.isNaN(date.getTime())) throw new Error("Enter a valid ISO date/time after the time zone.");
    let formatted;
    try {
      formatted = new Intl.DateTimeFormat("en-GB", { timeZone: zone, dateStyle: "full", timeStyle: "long" }).format(date);
    } catch {
      throw new Error("Unknown time zone. Use an IANA name such as Africa/Lagos or Europe/London.");
    }
    await ctx.reply("🌍 TIME ZONE\n\nZone: " + zone + "\n" + formatted);
  }, ["tz"]),

  makeCommand("password", "Generate a secure random password locally; no service or account is used.", async ctx => {
    const input = argsOf(ctx);
    const length = input ? Number(input) : 20;
    if (!Number.isInteger(length) || length < 8 || length > 64) {
      throw new Error("Usage: " + prefixOf(ctx) + "password 20 (choose 8–64 characters).");
    }
    const characters = PASSWORD_GROUPS.map(group => group[randomInt(group.length)]);
    while (characters.length < length) characters.push(PASSWORD_CHARACTERS[randomInt(PASSWORD_CHARACTERS.length)]);
    for (let index = characters.length - 1; index > 0; index -= 1) {
      const swapIndex = randomInt(index + 1);
      [characters[index], characters[swapIndex]] = [characters[swapIndex], characters[index]];
    }
    await ctx.reply("🔐 GENERATED PASSWORD\n\n" + characters.join("") + "\n\nKeep it private and store it safely.");
  }, ["passgen"]),

  makeCommand("uuid", "Generate a random UUID locally.", async ctx => {
    if (argsOf(ctx)) throw new Error("Usage: " + prefixOf(ctx) + "uuid");
    await ctx.reply("🆔 UUID\n\n" + randomUUID());
  }, ["guid"]),

  makeCommand("json", "Validate and format or minify JSON text.", async ctx => {
    let input = argsOf(ctx);
    if (!input) throw new Error("Usage: " + prefixOf(ctx) + "json format {\"name\":\"FEI\"}\nUse json minify <JSON> to minify.");
    let mode = "format";
    const modeMatch = input.match(/^(format|pretty|minify)\s+([\s\S]+)$/i);
    if (modeMatch) {
      mode = modeMatch[1].toLowerCase() === "minify" ? "minify" : "format";
      input = modeMatch[2].trim();
    }
    if (input.length > 8000) throw new Error("Keep JSON input under 8,000 characters.");
    let parsed;
    try {
      parsed = JSON.parse(input);
    } catch (error) {
      throw new Error("Invalid JSON: " + String(error.message || "Could not parse the input.").slice(0, 180));
    }
    const output = JSON.stringify(parsed, null, mode === "minify" ? 0 : 2);
    if (output.length > 3200) throw new Error("The formatted result is too long to send in one WhatsApp message.");
    await ctx.reply("✅ VALID JSON — " + mode.toUpperCase() + "\n\n" + output);
  }, ["prettyjson", "jsonformat"]),

  makeCommand("base64", "Encode text to Base64 or decode Base64 back to UTF-8.", async ctx => {
    const match = argsOf(ctx).match(/^(encode|decode)\s+([\s\S]+)$/i);
    if (!match) throw new Error("Usage: " + prefixOf(ctx) + "base64 encode Hello world\nOr: base64 decode SGVsbG8=");
    const mode = match[1].toLowerCase();
    const value = match[2].trim();
    if (value.length > 8000) throw new Error("Keep the input under 8,000 characters.");
    let output;
    if (mode === "encode") output = Buffer.from(value, "utf8").toString("base64");
    else {
      const compact = value.replace(/\s+/g, "");
      if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(compact)) {
        throw new Error("That is not valid standard Base64 text.");
      }
      output = Buffer.from(compact, "base64").toString("utf8");
    }
    if (output.length > 3200) throw new Error("The result is too long to send in one WhatsApp message.");
    await ctx.reply("🔁 BASE64 " + mode.toUpperCase() + "\n\n" + output);
  }, ["b64"]),

  makeCommand("dns", "Look up A, AAAA, MX, NS and TXT records with the system DNS resolver.", async ctx => {
    const raw = argsOf(ctx).toLowerCase().replace(/\.$/, "");
    const domain = domainToASCII(raw);
    if (!domain || domain.length > 253 || !domain.includes(".") ||
        !domain.split(".").every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) {
      throw new Error("Usage: " + prefixOf(ctx) + "dns example.com");
    }

    const resolver = new Resolver();
    const queries = [
      ["A", () => resolver.resolve4(domain)],
      ["AAAA", () => resolver.resolve6(domain)],
      ["MX", () => resolver.resolveMx(domain)],
      ["NS", () => resolver.resolveNs(domain)],
      ["TXT", () => resolver.resolveTxt(domain)]
    ];
    const results = await Promise.all(queries.map(async ([type, resolve]) => {
      try {
        const values = await resolve();
        return [type, values.map(value => {
          if (type === "MX") return String(value.priority) + " " + value.exchange;
          if (type === "TXT" && Array.isArray(value)) return value.join("");
          return String(value);
        }).slice(0, 5)];
      } catch {
        return [type, []];
      }
    }));

    const rows = results.filter(([, values]) => values.length)
      .map(([type, values]) => type + ":\n" + values.map(value => "• " + value).join("\n"));
    if (!rows.length) throw new Error("No DNS records were returned for " + domain + ".");
    await ctx.reply("🌐 DNS LOOKUP — " + domain + "\n\n" + rows.join("\n\n"));
  }, ["dnslookup"]),

  makeCommand("textstats", "Count characters, words, lines and paragraphs in text.", async ctx => {
    const input = argsOf(ctx);
    if (!input) throw new Error("Usage: " + prefixOf(ctx) + "textstats Paste your text here");
    const characters = Array.from(input).length;
    const words = input.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) || [];
    const lines = input.split(/\r\n|\r|\n/);
    const paragraphs = input.split(/\r?\n\s*\r?\n/).filter(value => value.trim());
    const withoutSpaces = Array.from(input.replace(/\s/gu, "")).length;
    await ctx.reply(
      "📝 TEXT STATISTICS\n\n" +
      "Characters: *" + characters + "*\n" +
      "Characters (no whitespace): *" + withoutSpaces + "*\n" +
      "Words: *" + words.length + "*\n" +
      "Lines: *" + lines.length + "*\n" +
      "Paragraphs: *" + paragraphs.length + "*"
    );
  }, ["textstat"]),

  makeCommand("hash", "Create a SHA-256 or SHA-512 hash of text locally.", async ctx => {
    let input = argsOf(ctx);
    if (!input) throw new Error("Usage: " + prefixOf(ctx) + "hash Hello world\nOr: hash sha512 Hello world");
    let algorithm = "sha256";
    const match = input.match(/^(sha256|sha512)\s+([\s\S]+)$/i);
    if (match) {
      algorithm = match[1].toLowerCase();
      input = match[2];
    }
    if (input.length > 10000) throw new Error("Keep the text under 10,000 characters.");
    const digest = createHash(algorithm).update(input, "utf8").digest("hex");
    await ctx.reply("🔏 " + algorithm.toUpperCase() + " HASH\n\n" + digest);
  }),

  makeCommand("reverse", "Reverse text while preserving Unicode characters.", async ctx => {
    const input = argsOf(ctx);
    if (!input) throw new Error("Usage: " + prefixOf(ctx) + "reverse FEI XMD");
    const characters = typeof Intl.Segmenter === "function"
      ? Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(input), item => item.segment)
      : Array.from(input);
    await ctx.reply("↩️ REVERSED TEXT\n\n" + characters.reverse().join(""));
  }, ["rev"]),

  makeCommand("case", "Convert text to uppercase, lowercase, title case or sentence case.", async ctx => {
    const match = argsOf(ctx).match(/^(upper|uppercase|lower|lowercase|title|sentence)\s+([\s\S]+)$/i);
    if (!match) throw new Error("Usage: " + prefixOf(ctx) + "case upper hello world\nModes: upper, lower, title, sentence");
    const mode = match[1].toLowerCase();
    const input = match[2];
    let output;
    if (mode === "upper" || mode === "uppercase") output = input.toLocaleUpperCase();
    else if (mode === "lower" || mode === "lowercase") output = input.toLocaleLowerCase();
    else if (mode === "title") {
      output = input.toLocaleLowerCase().replace(/(^|[\s([{])(\p{L})/gu, (_, before, letter) => before + letter.toLocaleUpperCase());
    } else {
      output = input.toLocaleLowerCase().replace(/(^\s*\p{L}|[.!?]\s+\p{L})/gu, value => value.toLocaleUpperCase());
    }
    await ctx.reply("🔤 " + mode.toUpperCase() + " CASE\n\n" + output);
  }, ["textcase"]),

  makeCommand("binary", "Convert UTF-8 text to binary or binary bytes back to text.", async ctx => {
    const match = argsOf(ctx).match(/^(encode|decode)\s+([\s\S]+)$/i);
    if (!match) throw new Error("Usage: " + prefixOf(ctx) + "binary encode FEI XMD\nOr: binary decode 01000110 01000101 01001001");
    const mode = match[1].toLowerCase();
    const value = match[2].trim();
    let output;
    if (mode === "encode") {
      const bytes = Buffer.from(value, "utf8");
      if (bytes.length > 300) throw new Error("Keep encoded text under 300 UTF-8 bytes.");
      output = Array.from(bytes, byte => byte.toString(2).padStart(8, "0")).join(" ");
    } else {
      const compact = value.replace(/\s+/g, "");
      if (!/^[01]+$/.test(compact) || compact.length % 8 !== 0 || compact.length > 2400) {
        throw new Error("Provide binary in complete 8-bit groups, such as 01001000 01101001.");
      }
      const bytes = [];
      for (let index = 0; index < compact.length; index += 8) bytes.push(Number.parseInt(compact.slice(index, index + 8), 2));
      output = Buffer.from(bytes).toString("utf8");
    }
    await ctx.reply("💻 BINARY " + mode.toUpperCase() + "\n\n" + output);
  }, ["bin"]),

  makeCommand("urlparse", "Inspect a URL's protocol, host, port, path and query parameters locally.", async ctx => {
    const input = argsOf(ctx);
    if (!input) throw new Error("Usage: " + prefixOf(ctx) + "urlparse https://example.com/path?name=FEI");
    let url;
    try {
      url = new URL(input);
    } catch {
      throw new Error("Provide a complete URL starting with http:// or https://.");
    }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
      throw new Error("Only HTTP and HTTPS URLs without embedded credentials are supported.");
    }
    const query = Array.from(url.searchParams.entries()).slice(0, 10);
    const rows = [
      "Protocol: " + url.protocol,
      "Host: " + url.hostname,
      "Port: " + (url.port || "Default"),
      "Path: " + (url.pathname || "/"),
      "Query parameters: " + query.length,
      ...(query.length ? query.map(([key, value]) => "• " + key + " = " + value) : ["• None"]),
      "Fragment: " + (url.hash || "None")
    ];
    await ctx.reply("🔎 URL INSPECTOR\n\n" + rows.join("\n"));
  }, ["parseurl"])
];

export default commands;
