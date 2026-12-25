const DEFAULT_ECHO_TTL_MS = 60_000;
const DEFAULT_FALLBACK_TTL_MS = 5_000;

function tupleKey(...parts) {
  return JSON.stringify(parts.map(part => String(part ?? "")));
}

export function createWordChainEchoGuard(options = {}) {
  const ttlMs = Number.isFinite(options.ttlMs) && options.ttlMs > 0
    ? options.ttlMs
    : DEFAULT_ECHO_TTL_MS;
  const fallbackTtlMs = Number.isFinite(options.fallbackTtlMs) && options.fallbackTtlMs > 0
    ? Math.min(options.fallbackTtlMs, ttlMs)
    : Math.min(DEFAULT_FALLBACK_TTL_MS, ttlMs);

  const pendingByChatAndText = new Map();
  const sentMessageIds = new Map();

  function removePending(token) {
    if (!token || !token.registered) return;
    const entries = pendingByChatAndText.get(token.bucketKey);
    if (entries) {
      const index = entries.indexOf(token);
      if (index !== -1) entries.splice(index, 1);
      if (entries.length === 0) pendingByChatAndText.delete(token.bucketKey);
    }
    token.registered = false;
  }

  function prune(now) {
    for (const [key, expiresAt] of sentMessageIds) {
      if (expiresAt <= now) sentMessageIds.delete(key);
    }

    for (const [key, entries] of pendingByChatAndText) {
      const active = entries.filter(entry => {
        if (entry.expiresAt > now) return true;
        entry.registered = false;
        return false;
      });
      if (active.length) pendingByChatAndText.set(key, active);
      else pendingByChatAndText.delete(key);
    }
  }

  function beginSend(chatId, text, now = Date.now()) {
    const chat = String(chatId || "");
    const body = String(text || "");
    if (!chat || !body) return null;

    prune(now);
    const token = {
      chatId: chat,
      bucketKey: tupleKey(chat, body),
      expiresAt: now + ttlMs,
      registered: true
    };
    const entries = pendingByChatAndText.get(token.bucketKey) || [];
    entries.push(token);
    pendingByChatAndText.set(token.bucketKey, entries);
    return token;
  }

  function sent(token, messageId, now = Date.now()) {
    if (!token) return;

    const id = String(messageId || "");
    if (id) {
      // The message may have echoed before sendMessage resolved. Remembering its
      // ID now also filters duplicate deliveries without relying on its text.
      removePending(token);
      sentMessageIds.set(tupleKey(token.chatId, id), now + ttlMs);
    } else if (token.registered) {
      // Rare fallback for senders that do not return a message key.
      token.expiresAt = now + fallbackTtlMs;
    }
    prune(now);
  }

  function failed(token, now = Date.now()) {
    if (!token || !token.registered) return;
    // A send can be accepted remotely even if the local promise rejects.
    // Keep the text-only fallback briefly to cover that ambiguous outcome.
    token.expiresAt = now + fallbackTtlMs;
    prune(now);
  }

  function shouldIgnore(msg, text, now = Date.now()) {
    const key = msg && msg.key;
    if (!key || key.fromMe !== true) return false;

    const chat = String(key.remoteJid || "");
    if (!chat) return false;
    prune(now);

    const id = String(key.id || "");
    if (id && sentMessageIds.has(tupleKey(chat, id))) return true;

    const body = String(text || "");
    if (!body) return false;
    const bucketKey = tupleKey(chat, body);
    const entries = pendingByChatAndText.get(bucketKey);
    if (!entries || entries.length === 0) return false;

    // Keep this pending match until the send settles so duplicate echoes racing
    // the send promise are also filtered. The send completion records its ID.
    return true;
  }

  return { beginSend, sent, failed, shouldIgnore };
}
