const PRESENCE_TTL_MS = 20_000;
const presenceBySession = new Map();

function normalizeJid(value) {
  return String(value || "").trim().toLowerCase().replace(/^(\d+):\d+@/, "$1@");
}
function cacheFor(sessionId = "primary") {
  const key = String(sessionId || "primary");
  if (!presenceBySession.has(key)) presenceBySession.set(key, new Map());
  return presenceBySession.get(key);
}

export function recordPresenceUpdate(update, now = Date.now(), sessionId = "primary") {
  const presences = update && update.presences;
  if (!presences || typeof presences !== "object") return 0;
  const cache = cacheFor(sessionId);
  let changed = 0;
  for (const [rawJid, details] of Object.entries(presences)) {
    const jid = normalizeJid(rawJid);
    if (!jid || !details || typeof details !== "object") continue;
    const state = String(details.lastKnownPresence || details.presence || details.status || "").toLowerCase();
    if (state === "unavailable" || state === "offline") {
      cache.delete(jid);
      changed += 1;
      continue;
    }
    if (["available", "online", "composing", "recording"].includes(state)) {
      cache.set(jid, { state, updatedAt: now });
      changed += 1;
    } else if (state === "paused") {
      const previous = cache.get(jid);
      if (previous) previous.updatedAt = now;
    }
  }
  return changed;
}

export function getKnownOnlineJids(jids, now = Date.now(), sessionId = "primary") {
  const cache = cacheFor(sessionId);
  const result = [];
  const seen = new Set();
  for (const rawJid of jids || []) {
    const jid = normalizeJid(rawJid);
    if (!jid || seen.has(jid)) continue;
    seen.add(jid);
    const record = cache.get(jid);
    if (!record) continue;
    if (now - record.updatedAt > PRESENCE_TTL_MS) {
      cache.delete(jid);
      continue;
    }
    result.push(jid);
  }
  return result;
}

export function clearPresenceCacheForTests(sessionId) {
  if (sessionId === undefined) presenceBySession.clear();
  else presenceBySession.delete(String(sessionId || "primary"));
}
