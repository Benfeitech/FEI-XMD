import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { proto } from "@whiskeysockets/baileys";

const require = createRequire(import.meta.url);

export const THEME_COLORS = Object.freeze({
  red: "FF0000", green: "00FF00", blue: "0000FF", yellow: "FFFF00",
  orange: "FF8000", pink: "FF69B4", purple: "800080", black: "000000",
  white: "FFFFFF", brown: "A52A2A", grey: "808080", gray: "808080",
  cyan: "00FFFF", lime: "00FF00", gold: "FFD700", silver: "C0C0C0",
  maroon: "800000", navy: "000080", teal: "008080", magenta: "FF00FF",
  violet: "8A2BE2", indigo: "4B0082", peach: "FFDAB9", sky: "87CEEB",
  mint: "98FF98", coral: "FF7F50", lavender: "E6E6FA", crimson: "DC143C",
  turquoise: "40E0D0"
});

export function normalizeThemeHex(value) {
  const input = String(value || "").trim().toLowerCase();
  if (THEME_COLORS[input]) return "#" + THEME_COLORS[input] + "FF";
  const hex = input.replace(/^#/, "").toUpperCase();
  if (/^[0-9A-F]{6}$/.test(hex)) return "#" + hex + "FF";
  if (/^[0-9A-F]{8}$/.test(hex)) return "#" + hex;
  return null;
}

export function themeArgb(value) {
  const normalized = normalizeThemeHex(value);
  if (!normalized) return null;
  return (0xFF000000 | parseInt(normalized.slice(1, 7), 16)) >>> 0;
}

export function installChatThemeProtoPatch(waProto = proto) {
  const Message = waProto?.Message;
  const ProtocolMessage = Message?.ProtocolMessage;
  if (!Message || !ProtocolMessage || Message.__feiChatThemeProtoPatched) {
    return Boolean(Message?.__feiChatThemeProtoPatched);
  }

  if (ProtocolMessage.Type && ProtocolMessage.Type.CHAT_THEME_SETTING == null) {
    ProtocolMessage.Type.CHAT_THEME_SETTING = 34;
    ProtocolMessage.Type[34] = "CHAT_THEME_SETTING";
  }

  if (typeof ProtocolMessage.encode === "function") {
    const originalEncode = ProtocolMessage.encode;
    ProtocolMessage.encode = function encodeChatTheme(message, writer) {
      const setting = message?.chatThemeSetting;
      const hasSetting = Boolean(setting && Object.prototype.hasOwnProperty.call(message, "chatThemeSetting"));
      if (hasSetting) delete message.chatThemeSetting;
      try {
        const output = originalEncode.call(this, message, writer);
        if (hasSetting) {
          const target = writer || output;
          const sub = target.uint32(242).fork();
          if (setting.settingTimestampMs != null) sub.uint32(8).int64(setting.settingTimestampMs);
          if (setting.clearTheme) sub.uint32(16).bool(true);
          if (setting.colorSchemeId) sub.uint32(26).string(setting.colorSchemeId);
          if (setting.solidColor) {
            const solid = sub.uint32(90).fork();
            if (setting.solidColor.backgroundLightArgb != null) solid.uint32(13).fixed32(setting.solidColor.backgroundLightArgb >>> 0);
            if (setting.solidColor.backgroundDarkArgb != null) solid.uint32(21).fixed32(setting.solidColor.backgroundDarkArgb >>> 0);
            if (setting.solidColor.isDoodleEnabled != null) solid.uint32(24).bool(Boolean(setting.solidColor.isDoodleEnabled));
            solid.ldelim();
          }
          if (setting.customImage) {
            const image = sub.uint32(106).fork();
            if (setting.customImage.directPath) image.uint32(10).string(setting.customImage.directPath);
            if (setting.customImage.mediaKey) image.uint32(18).bytes(setting.customImage.mediaKey);
            if (setting.customImage.fileEncSha256) image.uint32(26).bytes(setting.customImage.fileEncSha256);
            if (setting.customImage.fileSha256) image.uint32(34).bytes(setting.customImage.fileSha256);
            if (setting.customImage.dimLevel != null) image.uint32(45).float(setting.customImage.dimLevel);
            image.ldelim();
          }
          sub.ldelim();
        }
        return output;
      } finally {
        if (hasSetting) message.chatThemeSetting = setting;
      }
    };
  }

  if (typeof ProtocolMessage.fromObject === "function") {
    const originalFromObject = ProtocolMessage.fromObject;
    ProtocolMessage.fromObject = function fromObjectWithChatTheme(value) {
      const result = originalFromObject.call(this, value);
      if (value?.chatThemeSetting) result.chatThemeSetting = value.chatThemeSetting;
      return result;
    };
  }

  Object.defineProperty(Message, "__feiChatThemeProtoPatched", {
    value: true, configurable: false, enumerable: false, writable: false
  });
  return true;
}

function resolveBaileysSendFile() {
  const entry = require.resolve("@whiskeysockets/baileys");
  return path.join(path.dirname(entry), "Socket", "messages-send.js");
}

export function patchBaileysChatThemeMediaType() {
  try {
    const filename = resolveBaileysSendFile();
    let source = fs.readFileSync(filename, "utf8");
    if (source.includes("return 'chat_theme';")) return "present";

    const branch = "if (message.protocolMessage && message.protocolMessage.type === 34) {\n      return 'chat_theme';\n    }\n";
    const getMediaTypePattern = /(const getMediaType\s*=\s*(?:\(\s*message(?:\s*:[^)]*)?\s*\)|message)\s*=>\s*\{\s*)/;
    if (!getMediaTypePattern.test(source)) return "failed: getMediaType function not found";
    source = source.replace(getMediaTypePattern, (match) => match + branch);
    fs.writeFileSync(filename, source);
    return fs.readFileSync(filename, "utf8").includes("return 'chat_theme';")
      ? "patched"
      : "failed: patch verification failed";
  } catch (error) {
    return "failed: " + String(error?.message || error).slice(0, 180);
  }
}

export function fixWallpaperMediaMappings() {
  try {
    const baileys = require("@whiskeysockets/baileys");
    if (baileys.MEDIA_HKDF_KEY_MAPPING && !baileys.MEDIA_HKDF_KEY_MAPPING["chat-wallpaper-image"]) {
      baileys.MEDIA_HKDF_KEY_MAPPING["chat-wallpaper-image"] = "Chat Wallpaper";
    }
    if (baileys.MEDIA_PATH_MAP && !baileys.MEDIA_PATH_MAP["chat-wallpaper-image"]) {
      baileys.MEDIA_PATH_MAP["chat-wallpaper-image"] = "/mms/image";
    }
  } catch {}
}

export async function uploadChatWallpaper(sock, media) {
  fixWallpaperMediaMappings();
  const { encryptedStream } = await import("@whiskeysockets/baileys");
  if (typeof encryptedStream !== "function") {
    throw new Error("This Baileys build does not expose encryptedStream.");
  }
  const encrypted = await encryptedStream(media, "chat-wallpaper-image", { logger: sock.logger });
  let upload;
  try {
    upload = await sock.waUploadToServer(encrypted.encFilePath, {
      mediaType: "chat-wallpaper-image",
      fileEncSha256B64: encrypted.fileEncSha256.toString("base64")
    });
  } finally {
    await fs.promises.unlink(encrypted.encFilePath).catch(() => {});
  }
  if (!upload?.directPath) throw new Error("WhatsApp returned no wallpaper upload path.");
  return {
    directPath: upload.directPath,
    mediaKey: encrypted.mediaKey,
    fileEncSha256: encrypted.fileEncSha256,
    fileSha256: encrypted.fileSha256,
    dimLevel: 0
  };
}

export const THEME_SERVER_PATCH_STATE = "not-checked";
installChatThemeProtoPatch();
