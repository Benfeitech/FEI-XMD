import fs from "node:fs/promises";
import path from "node:path";

export const DEFAULT_GROUP_HISTORY_LIMIT = 500;

function unwrapMessage(input) {
  let current = input && typeof input === "object" ? input : {};
  for (let depth = 0; current && depth < 8; depth += 1) {
    const wrapped = current.ephemeralMessage?.message ||
      current.viewOnceMessage?.message ||
      current.viewOnceMessageV2?.message ||
      current.viewOnceMessageV2Extension?.message ||
      current.documentWithCaptionMessage?.message ||
      current.editedMessage?.message;
    if (!wrapped) break;
    current = wrapped;
  }
  return current || {};
}

const ACTIVITY_TYPES = new Set([
  "text", "image", "video", "voice-note", "audio", "document", "sticker",
  "location", "contact", "poll"
]);

function toTimestamp(value) {
  let raw = value;
  if (raw && typeof raw.toNumber === "function") raw = raw.toNumber();
  else if (raw && typeof raw === "object" && typeof raw.low === "number") raw = raw.low;
  const numeric = Number(raw);
  if (!Number.isFinite(numeric) || numeric <= 0) return Date.now();
  return numeric < 1000000000000 ? numeric * 1000 : numeric;
}

export function lagosDateKey(timestamp = Date.now()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date(timestamp));
  const fields = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return fields.year + "-" + fields.month + "-" + fields.day;
}

export function getStoredMessageType(message) {
  const body = unwrapMessage(message);
  if (body.reactionMessage) return "reaction";
  if (body.conversation != null || body.extendedTextMessage) return "text";
  if (body.imageMessage) return "image";
  if (body.videoMessage) return "video";
  if (body.audioMessage) {
    const audio = body.audioMessage;
    return audio.ptt || /audio\/ogg/i.test(String(audio.mimetype || "")) ? "voice-note" : "audio";
  }
  if (body.documentMessage) return "document";
  if (body.stickerMessage) return "sticker";
  if (body.locationMessage || body.liveLocationMessage) return "location";
  if (body.contactMessage || body.contactsArrayMessage) return "contact";
  if (body.pollCreationMessage || body.pollCreationMessageV2 || body.pollCreationMessageV3) return "poll";
  if (body.protocolMessage) return "protocol";
  const firstKey = Object.keys(body)[0];
  return firstKey ? String(firstKey).replace(/Message$/, "").toLowerCase() : "unknown";
}

function groupRecord() {
  return {
    messages: [],
    members: {},
    daily: { date: lagosDateKey(), total: 0, members: {} }
  };
}

function canCountActivity(entry) {
  if (!entry || entry.isReaction || entry.isBotCommand || entry.fromMe) return false;
  if (!ACTIVITY_TYPES.has(entry.type)) return false;
  if (entry.type === "text") return Boolean(String(entry.text || "").trim());
  return true;
}

function safeName(value, fallback) {
  const name = String(value || "").replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
  return (name || fallback || "Unknown member").slice(0, 80);
}

export function createGroupHistory(options = {}) {
  const configuredLimit = Number(options.maxMessagesPerGroup || process.env.FEI_GROUP_HISTORY_LIMIT || DEFAULT_GROUP_HISTORY_LIMIT);
  const maxMessagesPerGroup = Number.isInteger(configuredLimit) && configuredLimit > 0
    ? Math.min(configuredLimit, 5000)
    : DEFAULT_GROUP_HISTORY_LIMIT;
  const dataDirectory = path.resolve(String(options.dataDirectory || process.env.FEI_DATA_DIR || "./data"));
  const sessionId = String(options.sessionId || process.env.FEI_SESSION_ID || "primary")
    .replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80) || "primary";
  const filePath = path.join(dataDirectory, "group-message-history-" + sessionId + ".json");

  let data = { version: 1, groups: {} };
  let loaded = false;
  let loading = null;
  let flushTimer = null;
  let flushPromise = null;
  let dirty = false;
  let clearPromise = null;

  async function load() {
    if (loaded) return;
    if (loading) return loading;
    loading = (async () => {
      try {
        const raw = await fs.readFile(filePath, "utf8");
        const parsed = JSON.parse(raw);
        if (parsed && parsed.version === 1 && parsed.groups && typeof parsed.groups === "object") {
          data = parsed;
          for (const group of Object.values(data.groups)) {
            if (!Array.isArray(group.messages)) group.messages = [];
            if (!group.members || typeof group.members !== "object") group.members = {};
            if (!group.daily || typeof group.daily !== "object") {
              group.daily = { date: lagosDateKey(), total: 0, members: {} };
            }
            if (!group.daily.members || typeof group.daily.members !== "object") group.daily.members = {};
            if (group.messages.length > maxMessagesPerGroup) {
              group.messages = group.messages.slice(-maxMessagesPerGroup);
            }
          }
        }
      } catch (error) {
        if (!error || error.code !== "ENOENT") {
          console.warn("Could not read saved group message history; starting with an empty history:", error && error.message);
        }
      } finally {
        loaded = true;
        loading = null;
      }
    })();
    return loading;
  }

  function scheduleFlush() {
    dirty = true;
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      flush().catch(error => console.warn("Could not persist group message history:", error && error.message));
    }, 300);
    if (typeof flushTimer.unref === "function") flushTimer.unref();
  }

  async function flush() {
    await load();
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (flushPromise) {
      await flushPromise;
      if (dirty) return flush();
      return;
    }
    if (!dirty) return;

    dirty = false;
    const snapshot = JSON.stringify(data);
    flushPromise = (async () => {
      await fs.mkdir(dataDirectory, { recursive: true });
      const temporaryPath = filePath + "." + process.pid + ".tmp";
      await fs.writeFile(temporaryPath, snapshot, "utf8");
      await fs.rename(temporaryPath, filePath);
    })();

    try {
      await flushPromise;
    } catch (error) {
      dirty = true;
      throw error;
    } finally {
      flushPromise = null;
    }
    if (dirty) await flush();
  }

  async function record(message, metadata = {}) {
    await load();
    if (clearPromise) await clearPromise;
    const key = message && message.key;
    const groupJid = String(key && key.remoteJid || "");
    if (!groupJid.endsWith("@g.us") || !message || !message.message) return false;

    const senderJid = String(metadata.senderJid || key.participant || "");
    if (!senderJid || !senderJid.includes("@")) return false;
    const senderName = safeName(metadata.senderName || message.pushName, senderJid.split("@")[0]);
    const timestamp = toTimestamp(message.messageTimestamp);
    const text = String(metadata.text || "").replace(/\u0000/g, "").slice(0, 4000);
    const type = getStoredMessageType(message.message);
    const isReaction = type === "reaction";
    const isBotCommand = Boolean(metadata.isBotCommand);
    const fromMe = Boolean(key.fromMe);
    const id = String(key.id || "");
    const group = data.groups[groupJid] || (data.groups[groupJid] = groupRecord());

    if (id && group.messages.some(entry => entry.id === id && entry.senderJid === senderJid)) return false;

    const entry = { id, senderJid, senderName, timestamp, text, type, isReaction, isBotCommand, fromMe };
    group.messages.push(entry);
    if (group.messages.length > maxMessagesPerGroup) {
      group.messages.splice(0, group.messages.length - maxMessagesPerGroup);
    }

    if (!isReaction && type !== "protocol" && !fromMe) {
      const previous = group.members[senderJid] || { name: senderName, lastMessageTimestamp: 0 };
      group.members[senderJid] = {
        name: senderName,
        lastMessageTimestamp: Math.max(Number(previous.lastMessageTimestamp) || 0, timestamp)
      };
    }

    const today = lagosDateKey(Date.now());
    if (group.daily.date !== today) group.daily = { date: today, total: 0, members: {} };
    if (lagosDateKey(timestamp) === today && canCountActivity(entry)) {
      group.daily.total += 1;
      const previous = group.daily.members[senderJid] || { name: senderName, count: 0 };
      group.daily.members[senderJid] = {
        name: senderName,
        count: (Number(previous.count) || 0) + 1
      };
    }

    scheduleFlush();
    return true;
  }

  async function getRecentMessages(groupJid, limit = maxMessagesPerGroup) {
    await load();
    if (clearPromise) await clearPromise;
    const group = data.groups[String(groupJid || "")];
    const count = Math.max(0, Math.min(maxMessagesPerGroup, Math.floor(Number(limit) || 0)));
    return group ? (count ? group.messages.slice(-count) : []).map(entry => ({ ...entry })) : [];
  }

  async function getMembers(groupJid) {
    await load();
    if (clearPromise) await clearPromise;
    const group = data.groups[String(groupJid || "")];
    return group ? Object.fromEntries(Object.entries(group.members).map(([jid, member]) => [jid, { ...member }])) : {};
  }

  async function getDailyRanking(groupJid, now = Date.now()) {
    await load();
    if (clearPromise) await clearPromise;
    const group = data.groups[String(groupJid || "")];
    const date = lagosDateKey(now);
    if (!group || !group.daily || group.daily.date !== date) return { date, total: 0, members: [] };
    const members = Object.entries(group.daily.members || {})
      .map(([senderJid, member]) => ({
        senderJid,
        name: safeName(member.name, senderJid.split("@")[0]),
        count: Number(member.count) || 0
      }))
      .filter(member => member.count > 0)
      .sort((first, second) => second.count - first.count || first.name.localeCompare(second.name));
    return { date, total: Number(group.daily.total) || 0, members };
  }

  async function clear() {
    if (clearPromise) return clearPromise;
    clearPromise = (async () => {
      await load();
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      await flush().catch(error => console.warn("Could not flush group history before cleanup:", error?.message || error));
      const groupsCleared = Object.keys(data.groups).length;
      const messagesCleared = Object.values(data.groups).reduce((total, group) =>
        total + (Array.isArray(group.messages) ? group.messages.length : 0), 0);
      data = { version: 1, groups: {} };
      dirty = false;
      await fs.rm(filePath, { force: true });
      const directoryEntries = await fs.readdir(dataDirectory).catch(error => {
        if (error?.code === "ENOENT") return [];
        throw error;
      });
      const temporaryPrefix = path.basename(filePath) + ".";
      await Promise.all(directoryEntries
        .filter(name => name.startsWith(temporaryPrefix) && name.endsWith(".tmp"))
        .map(name => fs.rm(path.join(dataDirectory, name), { force: true })));
      return { groupsCleared, messagesCleared };
    })().finally(() => { clearPromise = null; });
    return clearPromise;
  }

  return {
    load, record, flush, clear, getRecentMessages, getMembers, getDailyRanking,
    get filePath() { return filePath; },
    get maxMessagesPerGroup() { return maxMessagesPerGroup; }
  };
}
