import fs from "node:fs/promises";
import path from "node:path";

const DEFAULT_SETTINGS = Object.freeze({
  autotype: false,
  autorec: false,
  alwayson: false,
  autoreact: false,
  reactmode: "✴️",
  reactkeys: [],
  antidel: false,
  antiedit: false,
  antilink: false,
  warnlinks: false,
  welcome: false,
  goodbye: false,
  welcomeMessage: "",
  goodbyeMessage: "",
  deltarget: "chat",
  edittarget: "chat",
  autoview: false,
  statusreact: false,
  statusreactmode: "random",
  statusreactkeys: [],
  anticall: false
});

const VALID_SETTING_KEYS = new Set(Object.keys(DEFAULT_SETTINGS));

function normalizeJid(value) {
  const jid = String(value || "").trim().toLowerCase().replace(/^(\d+):\d+@/, "$1@");
  return jid.includes("@") ? jid : "";
}

export function createSessionPreferences({
  sessionDirectory = "./auth_info_baileys",
  defaultPrefix = ".",
  defaultMode = "public"
} = {}) {
  const resolvedSession = path.resolve(String(sessionDirectory || "./auth_info_baileys"));
  // Store preferences beside, not inside, the Baileys auth folder. Each linked
  // user therefore gets separate settings and no WhatsApp auth files are touched.
  const filePath = path.join(path.dirname(resolvedSession), "fei-xmd-preferences.json");
  let state = null;
  let writeQueue = Promise.resolve();

  async function load() {
    if (state) return state;
    try {
      const saved = JSON.parse(await fs.readFile(filePath, "utf8"));
      state = {
        version: 1,
        prefix: validPrefix(saved.prefix) ? saved.prefix : defaultPrefix,
        mode: saved.mode === "private" ? "private" : "public",
        chats: saved.chats && typeof saved.chats === "object" ? saved.chats : {},
        commandBans: saved.commandBans && typeof saved.commandBans === "object" ? saved.commandBans : {},
        warnings: saved.warnings && typeof saved.warnings === "object" ? saved.warnings : {}
      };
    } catch (error) {
      if (error && error.code !== "ENOENT") {
        console.warn("Could not read FEI XMD session preferences; using defaults.");
      }
      state = { version: 1, prefix: defaultPrefix, mode: defaultMode, chats: {}, commandBans: {}, warnings: {} };
    }
    return state;
  }

  async function persist() {
    if (!state) return;
    const snapshot = JSON.stringify(state, null, 2);
    writeQueue = writeQueue.then(async () => {
      await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
      const temporaryPath = filePath + ".tmp";
      await fs.writeFile(temporaryPath, snapshot, { encoding: "utf8", mode: 0o600 });
      await fs.rename(temporaryPath, filePath);
    });
    await writeQueue;
  }

  function validPrefix(value) {
    if (typeof value !== "string" || !value || value !== value.trim()) return false;
    if (/[\s\p{Cc}]/u.test(value)) return false;
    const characterCount = [...value].length;
    return characterCount >= 1 && characterCount <= 16 && value.length <= 64;
  }

  async function getChatSettings(jid) {
    await load();
    return { ...DEFAULT_SETTINGS, ...(state.chats[String(jid || "")] || {}) };
  }

  async function setChatSetting(jid, key, value) {
    if (!VALID_SETTING_KEYS.has(key)) throw new Error("Unknown FEI XMD setting: " + key);
    await load();
    const id = String(jid || "");
    if (!id) throw new Error("A chat ID is required for this setting.");
    if (!state.chats[id]) state.chats[id] = {};
    state.chats[id][key] = value;
    await persist();
    return { ...DEFAULT_SETTINGS, ...state.chats[id] };
  }

  async function getEnabledChats(key) {
    await load();
    return Object.entries(state.chats)
      .filter(([jid, settings]) => jid !== "global" && settings && settings[key] === true)
      .map(([jid]) => jid);
  }

  async function getCommandBanAliases(sock, userJid) {
    const primary = normalizeJid(userJid);
    if (!primary) return [];
    const aliases = new Set([primary]);
    const mapping = sock && sock.signalRepository && sock.signalRepository.lidMapping;
    if (mapping) {
      try {
        const alias = primary.endsWith("@lid") && typeof mapping.getPNForLID === "function"
          ? await mapping.getPNForLID(primary)
          : primary.endsWith("@s.whatsapp.net") && typeof mapping.getLIDForPN === "function"
            ? await mapping.getLIDForPN(primary)
            : "";
        const normalized = normalizeJid(alias);
        if (normalized) aliases.add(normalized);
      } catch {
        // Address mappings can be unavailable while WhatsApp is syncing.
      }
    }
    return [...aliases];
  }

  async function isCommandBanned(userJid) {
    await load();
    return Boolean(state.commandBans[normalizeJid(userJid)]);
  }

  async function setCommandBanned(userJid, banned, bannedBy = "") {
    const jid = normalizeJid(userJid);
    if (!jid) throw new Error("A valid WhatsApp user JID is required.");
    await load();
    if (banned) state.commandBans[jid] = { at: Date.now(), by: normalizeJid(bannedBy) };
    else delete state.commandBans[jid];
    await persist();
    return Boolean(state.commandBans[jid]);
  }

  async function listCommandBans() {
    await load();
    return Object.entries(state.commandBans).map(([jid, record]) => ({
      jid, at: Number(record && record.at) || 0, by: record && record.by || ""
    })).sort((a, b) => b.at - a.at);
  }

  async function addWarning(jid, userJid) {
    const chatId = String(jid || "").trim();
    const memberId = normalizeJid(userJid);
    if (!chatId || !memberId) throw new Error("A group chat ID and valid member JID are required.");
    await load();
    if (!state.warnings || typeof state.warnings !== "object") state.warnings = {};
    const key = chatId + "|" + memberId;
    state.warnings[key] = Math.max(0, Number(state.warnings[key]) || 0) + 1;
    await persist();
    return state.warnings[key];
  }

  async function listWarnings(jid) {
    const chatId = String(jid || "").trim();
    await load();
    const prefix = chatId + "|";
    return Object.entries(state.warnings || {})
      .filter(([key, count]) => key.startsWith(prefix) && Number(count) > 0)
      .map(([key, count]) => ({ jid: key.slice(prefix.length), count: Number(count) }))
      .sort((a, b) => b.count - a.count);
  }

  async function getPrefix() {
    await load();
    return state.prefix;
  }

  async function setPrefix(value) {
    const prefix = String(value || "").trim();
    if (!validPrefix(prefix)) throw new Error("Choose 1–16 letters, symbols or emoji without spaces or control characters.");
    await load();
    state.prefix = prefix;
    await persist();
    return prefix;
  }

  async function getMode() {
    await load();
    return state.mode === "private" ? "private" : "public";
  }

  async function setMode(value) {
    const mode = String(value || "").trim().toLowerCase();
    if (mode !== "public" && mode !== "private") throw new Error("Mode must be public or private.");
    await load();
    state.mode = mode;
    await persist();
    return mode;
  }

  return {
    load,
    getChatSettings,
    setChatSetting,
    getEnabledChats,
    addWarning,
    listWarnings,
    getCommandBanAliases,
    isCommandBanned,
    setCommandBanned,
    listCommandBans,
    getPrefix,
    setPrefix,
    getMode,
    setMode,
    flush: () => writeQueue
  };
}
