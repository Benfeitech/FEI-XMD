import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { downloadMediaMessage, proto } from "@whiskeysockets/baileys";
import { getContextInfo, getQuotedKey } from "../lib/utils.js";
import { validateHttpUrl } from "../lib/api-client.js";
import {
  installChatThemeProtoPatch,
  patchBaileysChatThemeMediaType,
  themeArgb,
  uploadChatWallpaper,
  THEME_SERVER_PATCH_STATE
} from "../lib/chat-themes.js";

const require = createRequire(import.meta.url);
const BUBBLE_SCHEMES = Object.freeze({
  blue: "Default-Blue@Minimal",
  tonal: "Default-Blue@Tonal@Minimal",
  emerald: "Emerald@Minimal",
  emeraldtonal: "Emerald@Tonal@Minimal",
  pink: "Pink@Minimal",
  red: "Red@Minimal",
  royal: "Royal-Blue@Minimal",
  purple: "Tyrian-Purple@Minimal",
  green: "WhatsApp-Green@Minimal"
});

function scheduleThemeRestart() {
  const timer = setTimeout(() => process.exit(0), 1500);
  if (typeof timer.unref === "function") timer.unref();
}

async function sendTheme(ctx, setting, commandText) {
  installChatThemeProtoPatch(proto);
  const patchState = globalThis.__feiChatThemeServerPatch || THEME_SERVER_PATCH_STATE;
  if (patchState === "patched") {
    await ctx.reply("✅ The Baileys chat-theme patch has been installed. FEI XMD is restarting once to load it. Run " +
      commandText + " again in about 20 seconds.");
    scheduleThemeRestart();
    return "restart";
  }
  if (typeof patchState === "string" && patchState.startsWith("failed:")) {
    await ctx.reply("⚠️ Chat themes cannot be applied because the Baileys server patch failed: " + patchState.slice(8, 170));
    return "failed";
  }

  await ctx.sock.relayMessage(ctx.jid, {
    protocolMessage: {
      type: 34,
      chatThemeSetting: { settingTimestampMs: Date.now(), ...setting }
    }
  }, { additionalAttributes: { type: "media" } });
  return "sent";
}

function ownerOnly(ctx) {
  return Boolean(ctx.owner);
}

function quotedImageTarget(ctx) {
  const info = getContextInfo(ctx.msg?.message);
  const quotedMessage = info?.quotedMessage;
  if (!info?.stanzaId || !quotedMessage) return null;
  let current = quotedMessage;
  for (let depth = 0; depth < 8 && current; depth += 1) {
    if (current.imageMessage) break;
    current = current.ephemeralMessage?.message ||
      current.viewOnceMessage?.message ||
      current.viewOnceMessageV2?.message ||
      current.documentWithCaptionMessage?.message;
  }
  if (!current?.imageMessage) return null;
  const key = getQuotedKey(ctx.msg, ctx.sock) || {
    remoteJid: ctx.jid,
    id: String(info.stanzaId),
    ...(info.participant ? { participant: info.participant } : {})
  };
  return { key, message: quotedMessage };
}

export default [
  {
    name: "theme",
    aliases: ["chattheme", "wallcolor"],
    category: "Owner",
    description: "Set or clear the shared chat background colour.",
    ownerOnly: true,
    run: async ctx => {
      if (!ownerOnly(ctx)) return ctx.reply("🔒 Owner only.");
      const color = String(ctx.args || "").trim().split(/\s+/)[0]?.toLowerCase();
      if (!color || color === "list" || color === "help") {
        return ctx.reply(
          "🎨 *CHAT THEME — shared background colour*\n\n" +
          ".theme <colour> — set the background\n.theme off — restore the default\n\n" +
          "Colours: red, blue, green, yellow, orange, pink, purple, black, white, brown, grey, cyan, lime, gold, silver, maroon, navy, teal, magenta, violet, indigo, peach, sky, mint, coral, lavender, crimson, turquoise — or a hex code such as FF0000.\n\n" +
          "Run this in the chat you want to change."
        );
      }
      if (["off", "clear", "default"].includes(color)) {
        const result = await sendTheme(ctx, { clearTheme: true }, ".theme off");
        if (result === "sent") await ctx.reply("✅ Shared chat background cleared.");
        return;
      }
      const argb = themeArgb(color);
      if (argb == null) return ctx.reply('🎨 Unknown colour "' + color + '". Use .theme list.');
      const result = await sendTheme(ctx, {
        solidColor: { backgroundLightArgb: argb, backgroundDarkArgb: argb, isDoodleEnabled: false }
      }, ".theme " + color);
      if (result === "sent") await ctx.reply("✅ Shared chat background set to " + color + ".");
    }
  },
  {
    name: "bubblecolor",
    aliases: ["chatbubble", "bubblecolour"],
    category: "Owner",
    description: "Set the shared WhatsApp chat bubble colour.",
    ownerOnly: true,
    run: async ctx => {
      if (!ownerOnly(ctx)) return ctx.reply("🔒 Owner only.");
      const color = String(ctx.args || "").trim().toLowerCase();
      if (!color || color === "list" || color === "help") {
        return ctx.reply("🫧 *BUBBLE COLOUR*\n\n.bubblecolor <name>\n\nAvailable: blue, tonal, emerald, emeraldtonal, pink, red, royal, purple, green.");
      }
      const scheme = BUBBLE_SCHEMES[color];
      if (!scheme) return ctx.reply('🫧 Unknown bubble colour "' + color + '". Use .bubblecolor list.');
      const result = await sendTheme(ctx, { colorSchemeId: scheme }, ".bubblecolor " + color);
      if (result === "sent") await ctx.reply("✅ Shared chat bubble colour set to " + color + ".");
    }
  },
  {
    name: "wallpaper",
    aliases: ["wall", "setwallpaper", "chatwallpaper"],
    category: "Owner",
    description: "Set a shared chat wallpaper from a replied image or image URL.",
    ownerOnly: true,
    run: async ctx => {
      if (!ownerOnly(ctx)) return ctx.reply("🔒 Owner only.");
      const patchState = globalThis.__feiChatThemeServerPatch || THEME_SERVER_PATCH_STATE;
      if (patchState === "patched") {
        await ctx.reply("✅ The Baileys chat-theme patch has been installed. FEI XMD is restarting once. Run .wallpaper again in about 20 seconds.");
        scheduleThemeRestart();
        return;
      }
      if (typeof patchState === "string" && patchState.startsWith("failed:")) {
        return ctx.reply("⚠️ Wallpaper cannot be set because the Baileys server patch failed: " + patchState.slice(8, 170));
      }

      try {
        let media = null;
        const target = quotedImageTarget(ctx);
        if (target) {
          media = await downloadMediaMessage(target, "buffer", {}, {
            logger: ctx.logger,
            reuploadRequest: typeof ctx.sock.updateMediaMessage === "function"
              ? message => ctx.sock.updateMediaMessage(message)
              : undefined
          });
          if (!Buffer.isBuffer(media) || !media.length) throw new Error("Could not download the quoted image. Try sending it again.");
          if (media.length > 16 * 1024 * 1024) throw new Error("The wallpaper image must be under 16 MB.");
        } else {
          const rawUrl = String(ctx.args || "").trim().split(/\s+/)[0];
          if (!rawUrl) {
            return ctx.reply("🖼️ *SHARED CHAT WALLPAPER*\n\nReply to an image with .wallpaper, or use .wallpaper https://example.com/image.jpg.\nThe image is applied to everyone in this chat.");
          }
          media = { url: validateHttpUrl(rawUrl, "image") };
        }

        const customImage = await uploadChatWallpaper(ctx.sock, media);
        const result = await sendTheme(ctx, { customImage }, ".wallpaper");
        if (result === "sent") await ctx.reply("✅ Shared chat wallpaper updated.");
      } catch (error) {
        await ctx.reply("❌ Wallpaper failed: " + String(error?.message || error).slice(0, 180));
      }
    }
  },
  {
    name: "themecheck",
    aliases: ["themestatus", "checktheme"],
    category: "Owner",
    description: "Check the installed Baileys chat-theme patch.",
    ownerOnly: true,
    run: async ctx => {
      if (!ownerOnly(ctx)) return ctx.reply("🔒 Owner only.");
      try {
        const state = globalThis.__feiChatThemeServerPatch || THEME_SERVER_PATCH_STATE || patchBaileysChatThemeMediaType();
        globalThis.__feiChatThemeServerPatch = state;
        const entry = require.resolve("@whiskeysockets/baileys");
        const sendFile = path.join(path.dirname(entry), "Socket", "messages-send.js");
        const packageFile = path.join(path.dirname(entry), "package.json");
        let version = "?";
        try { version = JSON.parse(fs.readFileSync(packageFile, "utf8")).version || "?"; } catch {}
        const source = fs.readFileSync(sendFile, "utf8");
        const hasBranch = source.includes("return 'chat_theme';");
        let botAdmin = "not applicable";
        if (String(ctx.jid || "").endsWith("@g.us")) {
          try {
            const metadata = await ctx.sock.groupMetadata(ctx.jid);
            const me = String(ctx.sock.user?.id || "").split(":")[0];
            const participant = (metadata.participants || []).find(item => String(item.id || "").split(":")[0] === me);
            botAdmin = participant ? String(Boolean(participant.admin)) : "bot not found in participants";
          } catch {
            botAdmin = "unavailable";
          }
        }
        let message = "🔍 *CHAT THEME CHECK*\n\nPatch state: " + state +
          "\nBaileys version: " + version +
          "\nchat_theme branch: " + hasBranch +
          "\nBot is group admin: " + botAdmin +
          "\nPatched file: " + sendFile;
        if (state === "patched") message += "\n\nPatch installed. The bot will restart the first time you run a theme command.";
        await ctx.reply(message);
      } catch (error) {
        await ctx.reply("Theme check failed: " + String(error?.message || error).slice(0, 180));
      }
    }
  }
];
