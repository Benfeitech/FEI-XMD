import { downloadMediaMessage } from "@whiskeysockets/baileys";
import {
  getContextInfo, getQuoted, messageText, numberFromJid,
  requireGroupAdmin, unwrapMessage
} from "../lib/command-helpers.js";
import { POWERED_FOOTER } from "../lib/api-client.js";

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function ownerOnly(ctx, action) {
  if (ctx.owner) return true;
  await ctx.reply("⛔ Only the bot owner can manage " + (action || "this setting") + ".");
  return false;
}

function toggle(name, setting, category, options = {}) {
  return {
    name,
    aliases: options.aliases || [],
    category,
    description: options.description || "Toggle " + name + ".",
    run: async ctx => {
      if (options.ownerOnly) {
        if (!(await ownerOnly(ctx, name))) return;
      } else if (ctx.jid.endsWith("@g.us")) {
        if (!await requireGroupAdmin(ctx)) return;
      } else if (!ctx.owner) {
        await ctx.reply("⛔ Only the bot owner can change this private-chat setting.");
        return;
      }

      const target = options.global ? "global" : ctx.jid;
      const raw = String(ctx.args || "").trim().toLowerCase();
      const settings = await ctx.features.getChatSettings(target);
      if (raw !== "on" && raw !== "off") {
        await ctx.reply("⚙️ " + name + ": " + (settings[setting] ? "ON" : "OFF") +
          "\nUsage: " + ctx.config.prefix + name + " on/off");
        return;
      }
      const enabled = raw === "on";
      await ctx.features.setChatSetting(target, setting, enabled);
      if (options.onChange) await options.onChange(ctx, enabled);
      await ctx.reply("✅ " + name + " " + (enabled ? "enabled." : "disabled."));
    }
  };
}

export default [
  {
    name: "typing",
    category: "Presence",
    description: "Show a typing indicator briefly in this chat.",
    run: async ctx => {
      if (ctx.jid.endsWith("@g.us")) {
        if (!await requireGroupAdmin(ctx)) return;
      } else if (!ctx.owner) {
        await ctx.reply("⛔ Only the bot owner can manage presence indicators in a private chat.");
        return;
      }
      await ctx.sock.sendPresenceUpdate("composing", ctx.jid);
      await wait(2200);
      await ctx.sock.sendPresenceUpdate("paused", ctx.jid).catch(() => {});
      await ctx.reply("⌨️ Typing indicator sent.");
    }
  },
  {
    name: "recording",
    category: "Presence",
    description: "Show a recording indicator without sending audio.",
    run: async ctx => {
      if (ctx.jid.endsWith("@g.us")) {
        if (!await requireGroupAdmin(ctx)) return;
      } else if (!ctx.owner) {
        await ctx.reply("⛔ Only the bot owner can manage presence indicators in a private chat.");
        return;
      }
      await ctx.sock.sendPresenceUpdate("recording", ctx.jid);
      await wait(2200);
      await ctx.sock.sendPresenceUpdate("paused", ctx.jid).catch(() => {});
      await ctx.reply("🎙️ Recording indicator sent. No audio was recorded or sent.");
    }
  },
  toggle("autotype", "autotype", "Presence", {
    description: "Show a typing indicator when this chat sends a message."
  }),
  toggle("online", "alwayson", "Presence", {
    aliases: ["alwayson"],
    global: true,
    ownerOnly: true,
    description: "Toggle whether FEI XMD publishes its online presence continuously.",
    onChange: async (ctx, enabled) => {
      await ctx.sock.sendPresenceUpdate(enabled ? "available" : "unavailable").catch(() => {});
    }
  }),
  toggle("statusreact", "statusreact", "Status", {
    global: true,
    ownerOnly: true,
    description: "Automatically react to new WhatsApp statuses."
  }),
  {
    name: "statusreactmode",
    category: "Status",
    description: "Choose the emoji used by status auto-react.",
    run: async ctx => {
      if (!(await ownerOnly(ctx, "status auto-react"))) return;
      const emoji = String(ctx.args || "").trim();
      const settings = await ctx.features.getChatSettings("global");
      if (!emoji) {
        await ctx.reply("Current status auto-react emoji: " + (settings.statusreactmode || "random") +
          "\nUsage: " + ctx.config.prefix + "statusreactmode random\nOr: " + ctx.config.prefix + "statusreactmode ❤️");
        return;
      }
      if (emoji.length > 8 || /[\r\n]/.test(emoji)) {
        await ctx.reply("Use 'random' or one short emoji.");
        return;
      }
      await ctx.features.setChatSetting("global", "statusreactmode", emoji === "random" ? "random" : emoji);
      await ctx.reply("✅ Status auto-react emoji set to " + emoji + ".");
    }
  },
  {
    name: "statusreactkeys",
    category: "Status",
    description: "Only auto-react to statuses containing specific words.",
    run: async ctx => {
      if (!(await ownerOnly(ctx, "status auto-react keywords"))) return;
      const raw = String(ctx.args || "").trim();
      const settings = await ctx.features.getChatSettings("global");
      if (!raw) {
        await ctx.reply("Current status auto-react keywords: " +
          ((settings.statusreactkeys || []).join(", ") || "All statuses") +
          "\nUsage: " + ctx.config.prefix + "statusreactkeys word1, word2\nUse " +
          ctx.config.prefix + "statusreactkeys clear to remove the filter.");
        return;
      }
      const values = raw.toLowerCase() === "clear" ? [] :
        raw.split(",").map(value => value.trim().slice(0, 60)).filter(Boolean).slice(0, 20);
      await ctx.features.setChatSetting("global", "statusreactkeys", values);
      await ctx.reply("✅ Status auto-react keyword filter " +
        (values.length ? "set: " + values.join(", ") : "cleared; all statuses can be reacted to.") + ".");
    }
  },
  toggle("autorec", "autorec", "Presence", {
    description: "Show a brief recording indicator for incoming messages."
  }),
  {
    name: "pres",
    category: "Presence",
    description: "Set the bot's WhatsApp availability.",
    run: async ctx => {
      if (!(await ownerOnly(ctx, "presence"))) return;
      const value = String(ctx.args || "").trim().toLowerCase();
      if (value !== "online" && value !== "offline") {
        await ctx.reply("Usage: " + ctx.config.prefix + "pres online/offline");
        return;
      }
      await ctx.sock.sendPresenceUpdate(value === "online" ? "available" : "unavailable");
      await ctx.features.setChatSetting("global", "alwayson", value === "online");
      await ctx.reply("✅ Presence set to " + value + ".");
    }
  },
  {
    name: "autostatus",
    aliases: ["autoview"],
    category: "Status",
    description: "Automatically view new statuses and control status reactions.",
    run: async ctx => {
      if (!(await ownerOnly(ctx, "automatic status view"))) return;
      const parts = String(ctx.args || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
      const settings = await ctx.features.getChatSettings("global");
      if (!parts.length) {
        await ctx.reply("📱 Auto status view: " + (settings.autoview ? "ON" : "OFF") +
          "\n💚 Status reactions: " + (settings.statusreact ? "ON" : "OFF") +
          "\nUsage: " + ctx.config.prefix + "autostatus on/off\n       " +
          ctx.config.prefix + "autostatus react on/off");
        return;
      }
      if (["on", "off"].includes(parts[0]) && parts.length === 1) {
        const enabled = parts[0] === "on";
        await ctx.features.setChatSetting("global", "autoview", enabled);
        await ctx.reply("✅ Automatic status viewing " + (enabled ? "enabled." : "disabled."));
        return;
      }
      if (parts[0] === "react" && ["on", "off"].includes(parts[1]) && parts.length === 2) {
        const enabled = parts[1] === "on";
        await ctx.features.setChatSetting("global", "statusreact", enabled);
        await ctx.reply("✅ Automatic status reactions " + (enabled ? "enabled." : "disabled."));
        return;
      }
      await ctx.reply("Usage: " + ctx.config.prefix + "autostatus on/off\nOr: " +
        ctx.config.prefix + "autostatus react on/off");
    }
  },
  {
    name: "status",
    category: "Status",
    description: "Post a text WhatsApp status.",
    run: async ctx => {
      if (!(await ownerOnly(ctx, "status posting"))) return;
      const text = String(ctx.args || "").trim();
      if (!text) {
        await ctx.reply("Usage: " + ctx.config.prefix + "status Your status text");
        return;
      }
      await ctx.sock.sendMessage("status@broadcast", { text: text.slice(0, 65000) });
      await ctx.reply("✅ Status post request sent. Confirm it appears in WhatsApp; status posting can vary by WhatsApp/Baileys version.");
    }
  },
  {
    name: "gcstatus",
    aliases: ["groupstatus"],
    category: "Status",
    description: "Post text or quoted image, video, audio, or sticker as a group status.",
    run: async ctx => {
      // fromMe identifies the WhatsApp account this runtime is actually connected to.
      // Do not use ctx.owner here: that also includes the extra numbers in bot config.
      if (ctx.msg?.key?.fromMe !== true) {
        const botUrl = String(ctx.config.botUrl || "https://fei-xmd.benfeilab.com").trim();
        await ctx.sendPlain({
          text: "⛔ Only the connected FEI XMD account (bot owner) can use this command.\n\nConnect your own FEI XMD bot to post group statuses:\n" + botUrl
        }, true);
        return;
      }
      const quoted = getQuoted(ctx);
      const body = quoted ? unwrapMessage(quoted.message) : null;
      const kind = body
        ? body.imageMessage ? "image"
          : body.videoMessage ? "video"
            : body.audioMessage ? "audio"
              : body.stickerMessage ? "sticker" : ""
        : "";
      const text = String(ctx.args || "").trim();
      if (!kind && !text) {
        await ctx.reply("Reply to an image/video/audio/sticker with " + ctx.config.prefix +
          "gcstatus [caption], or send " + ctx.config.prefix + "gcstatus Your text here");
        return;
      }
      if (kind && !["image", "video", "audio", "sticker"].includes(kind)) {
        await ctx.reply("Unsupported quoted media. Reply to an image, video, audio, or sticker.");
        return;
      }
      const post = content => ctx.sock.sendMessage(ctx.jid, {
        ...content,
        contextInfo: {
          isGroupStatus: true,
          statusSourceType: content.text ? "TEXT" : content.audio ? "AUDIO" : content.sticker ? "IMAGE" : content.video ? "VIDEO" : "IMAGE",
          statusAttributions: [{ type: 10 }],
          statusAudienceMetadata: { audienceType: "CLOSE_FRIENDS" }
        }
      });
      await ctx.react("⏳");
      try {
        if (!kind) {
          await post({ text: text.slice(0, 60000), backgroundColor: "#9C27B0" });
        } else {
          const buffer = await downloadMediaMessage(quoted.wrapped, "buffer", {}, {
            reuploadRequest: ctx.sock.updateMediaMessage
          });
          if (!buffer?.length) throw new Error("The quoted media could not be downloaded.");
          const caption = text ||
            body.imageMessage?.caption || body.videoMessage?.caption || "";
          if (kind === "audio") {
            await post({ audio: buffer, mimetype: body.audioMessage?.mimetype || "audio/ogg; codecs=opus", ptt: Boolean(body.audioMessage?.ptt) });
          } else if (kind === "sticker") await post({ sticker: buffer });
          else await post({ [kind]: buffer, caption: caption.slice(0, 4000) });
        }
        await ctx.react("✅");
        await ctx.send({ text: "✅ Group status posted.\n\n" + POWERED_FOOTER }, false, true);
      } catch (error) {
        await ctx.react("❌");
        await ctx.reply("⚠️ Failed to post group status: " + String(error?.message || error).slice(0, 220));
      }
    }
  },
  {
    name: "statusinfo",
    category: "Status",
    description: "Show basic metadata for a replied-to status update.",
    run: async ctx => {
      const info = getContextInfo(ctx.msg?.message);
      if (!info?.stanzaId) {
        await ctx.reply("Reply to a status update with " + ctx.config.prefix + "statusinfo.");
        return;
      }
      await ctx.reply("📱 Status information\nMessage ID: " + info.stanzaId +
        "\nPosted by: " + String(info.participant || "Unavailable") +
        "\nMedia/content: not downloaded by this command.");
    }
  },
  {
    name: "statusmention",
    category: "Status",
    description: "Post a text status mentioning the current group's members.",
    run: async ctx => {
      const group = await requireGroupAdmin(ctx);
      if (!group) return;
      const text = String(ctx.args || "").trim();
      if (!text) {
        await ctx.reply("Usage: " + ctx.config.prefix + "statusmention Your status text");
        return;
      }
      const mentions = (group.participants || [])
        .map(participant => participant.id || participant.jid || "")
        .filter(jid => String(jid).includes("@")).slice(0, 100);
      await ctx.sock.sendMessage("status@broadcast", {
        text: text.slice(0, 60000),
        mentions
      }, { statusJidList: mentions });
      await ctx.reply("✅ Status-with-mentions request sent. Confirm display in WhatsApp.");
    }
  }
].filter(command => ["typing","recording","autotype","online","autorec","pres","status","statusinfo","statusmention"].includes(command.name));
