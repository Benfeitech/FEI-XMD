export const SAVE_EMOJI_ALIASES = Object.freeze(["💯", "🙂"]);

export const HIDDEN_VIEW_ONCE_SHORTCUTS = Object.freeze({
  vv: Object.freeze(["😎", "😏", "🥰"]),
  vv2: Object.freeze(["❤️", "💙", "😊", "🫣", "👍"])
});

function normalizeEmoji(value) {
  return String(value || "").trim().normalize("NFC").replace(/\uFE0F/g, "");
}

const VV_SHORTCUTS = new Set(HIDDEN_VIEW_ONCE_SHORTCUTS.vv.map(normalizeEmoji));
const VV2_SHORTCUTS = new Set(HIDDEN_VIEW_ONCE_SHORTCUTS.vv2.map(normalizeEmoji));
const SAVE_SHORTCUTS = new Set(SAVE_EMOJI_ALIASES.map(normalizeEmoji));

export function getViewOnceEmojiCommand(value, prefix = "") {
  let text = String(value || "").trim();
  if (prefix && text.startsWith(prefix)) text = text.slice(prefix.length).trim();
  const emoji = normalizeEmoji(text);
  if (VV_SHORTCUTS.has(emoji)) return "vv";
  if (VV2_SHORTCUTS.has(emoji)) return "vv2";
  return null;
}

export function getViewOnceReplyEmojiCommand(value, contextInfo, prefix = "") {
  if (!contextInfo || !contextInfo.stanzaId) return null;
  return getViewOnceEmojiCommand(value, prefix);
}

export function isSaveEmojiText(value) {
  return SAVE_SHORTCUTS.has(normalizeEmoji(value));
}

export function getHidetagEmojiPayload(value) {
  const text = String(value || "").normalize("NFC").trimStart();
  const match = text.match(/^👋\uFE0F?\s+([\s\S]+)$/u);
  const payload = match?.[1]?.trim();
  return payload || null;
}

export function isHidetagEmojiText(text) {
  return getHidetagEmojiPayload(text) !== null;
}

export function hasViewOnceWrapperDeep(message, depth = 0) {
  if (!message || typeof message !== "object" || depth > 8) return false;
  for (const [key, value] of Object.entries(message)) {
    if (/viewOnceMessage/i.test(key)) return true;
    if (/^(image|video|audio|document)Message$/.test(key) &&
        value && typeof value === "object" &&
        (value.viewOnce === true || value.isViewOnce === true)) return true;
    if (/(?:Message|message)$/.test(key) && value && typeof value === "object" &&
        !Buffer.isBuffer(value) && !(value instanceof Uint8Array) &&
        hasViewOnceWrapperDeep(value, depth + 1)) return true;
  }
  return false;
}
