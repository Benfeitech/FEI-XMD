import {
  getContextInfo, getTargets, normalizeJid, numberFromJid
} from "../lib/command-helpers.js";
import { isOwnerNumber } from "../lib/owner-utils.js";

async function ownerOnly(ctx, action) {
  if (ctx.owner) return true;
  await ctx.reply("⛔ Only the bot owner can use " + (action || "this command") + ".");
  return false;
}

function settingsToggle(name, setting, options = {}) {
  return {
    name,
    aliases: options.aliases || [],
    category: options.category || "Bot Settings",
    ownerOnly: Boolean(options.ownerOnly),
    description: options.description || "Toggle " + name + ".",
    run: async ctx => {
      if (options.ownerOnly) {
        if (!(await ownerOnly(ctx, name))) return;
      } else if (ctx.jid.endsWith("@g.us")) {
        const { requireGroupAdmin } = await import("../lib/command-helpers.js");
        if (!await requireGroupAdmin(ctx)) return;
      } else if (!ctx.owner) {
        await ctx.reply("⛔ Only the bot owner can change this private-chat setting.");
        return;
      }
      const raw = String(ctx.args || "").trim().toLowerCase();
      const target = options.global ? "global" : ctx.jid;
      const current = await ctx.features.getChatSettings(target);
      if (raw !== "on" && raw !== "off") {
        await ctx.reply("⚙️ " + name + ": " + (current[setting] ? "ON" : "OFF") +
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
    name: "ban",
    category: "Owner",
    ownerOnly: true,
    description: "Block a user from running bot commands until unbanned.",
    run: async ctx => {
      if (!(await ownerOnly(ctx, "ban"))) return;
      const targets = getTargets(ctx).slice(0, 10);
      if (!targets.length) {
        await ctx.reply("Usage: " + ctx.config.prefix + "ban @user (mention, reply, or phone number).");
        return;
      }
      const self = new Set([ctx.sock.user?.id, ctx.sock.user?.lid].map(normalizeJid).filter(Boolean));
      const changed = [];
      const skipped = [];
      for (const target of targets) {
        if (self.has(target) || isOwnerNumber(ctx.config, target)) {
          skipped.push("@" + numberFromJid(target) + " (protected account)");
          continue;
        }
        const aliases = await ctx.features.getCommandBanAliases(ctx.sock, target);
        const already = (await Promise.all(aliases.map(alias => ctx.features.isCommandBanned(alias)))).some(Boolean);
        for (const alias of aliases) await ctx.features.setCommandBanned(alias, true, ctx.senderJid);
        if (already) skipped.push("@" + numberFromJid(target) + " (already banned)");
        else changed.push(target);
      }
      const lines = ["🚫 *BOT COMMAND ACCESS UPDATE*"];
      if (changed.length) lines.push("Banned: " + changed.map(jid => "@" + numberFromJid(jid)).join(", "));
      if (skipped.length) lines.push("Skipped: " + skipped.join(", "));
      lines.push("Banned users cannot use commands until the owner unbans them.");
      await ctx.send({ text: lines.join("\n"), mentions: changed }, true, false);
    }
  },
  {
    name: "unban",
    category: "Owner",
    ownerOnly: true,
    description: "Restore a user's ability to run bot commands.",
    run: async ctx => {
      if (!(await ownerOnly(ctx, "unban"))) return;
      const targets = getTargets(ctx).slice(0, 10);
      if (!targets.length) {
        await ctx.reply("Usage: " + ctx.config.prefix + "unban @user (mention, reply, or phone number).");
        return;
      }
      const changed = [];
      const absent = [];
      for (const target of targets) {
        const aliases = await ctx.features.getCommandBanAliases(ctx.sock, target);
        const wasBanned = (await Promise.all(aliases.map(alias => ctx.features.isCommandBanned(alias)))).some(Boolean);
        if (!wasBanned) {
          absent.push("@" + numberFromJid(target));
          continue;
        }
        for (const alias of aliases) await ctx.features.setCommandBanned(alias, false, ctx.senderJid);
        changed.push(target);
      }
      const lines = ["✅ *BOT COMMAND ACCESS UPDATE*"];
      if (changed.length) lines.push("Unbanned: " + changed.map(jid => "@" + numberFromJid(jid)).join(", "));
      if (absent.length) lines.push("Not on the ban list: " + absent.join(", "));
      await ctx.send({ text: lines.join("\n"), mentions: changed }, true, false);
    }
  },
  {
    name: "ownerinfo",
    aliases: ["botinfo"],
    category: "Owner",
    ownerOnly: true,
    description: "Show owner-only bot information.",
    run: async ctx => {
      await ctx.reply("👑 " + ctx.config.name + " OWNER INFO\n" +
        "Owner: " + ctx.config.ownerName + "\n" +
        "Version: " + ctx.config.version + "\n" +
        "Mode: " + ctx.mode.toUpperCase() + "\n" +
        "Prefix: " + ctx.config.prefix);
    }
  },
  {
    name: "settings",
    category: "Bot Settings",
    ownerOnly: true,
    description: "Show bot settings.",
    run: async ctx => {
      await ctx.reply("⚙️ " + ctx.config.name + " Settings\n" +
        "• Prefix: " + ctx.config.prefix + "\n" +
        "• Mode: " + ctx.mode.toUpperCase() + "\n" +
        "• Version: " + ctx.config.version + "\n" +
        "• Channel attribution: " + (ctx.config.channel.jid ? "Random (~40% of command interactions)" : "Disabled") + "\n" +
        "• Pairing method: " + ctx.config.pairingMethod);
    }
  },
  {
    name: "setprefix",
    category: "Bot Settings",
    ownerOnly: true,
    description: "Choose a custom letter, word, symbol or emoji used to start bot commands.",
    run: async ctx => {
      if (!(await ownerOnly(ctx, "setprefix"))) return;
      const prefix = String(ctx.args || "").trim();
      if (!prefix) {
        await ctx.reply("Usage: " + ctx.config.prefix + "setprefix abc\nYou can use letters, words, symbols or emoji (up to 16 characters, no spaces).");
        return;
      }
      const saved = await ctx.setPrefix(prefix);
      await ctx.reply("✅ Prefix saved as " + saved + "\nUse " + saved + "menu to open the menu.");
    }
  },
  {
    name: "privacy",
    category: "Bot Settings",
    ownerOnly: true,
    description: "Explain the current privacy mode.",
    run: async ctx => {
      await ctx.reply("🔐 Current mode: " + ctx.mode.toUpperCase() + "\n" +
        (ctx.mode === "private"
          ? "Only the owner can run commands. Other users' commands are ignored."
          : "Commands are available to users. Owner-only commands remain protected.") +
        "\nChange it with " + ctx.config.prefix + "mode private or " + ctx.config.prefix + "mode public.");
    }
  },
  {
    name: "mode",
    category: "Bot Settings",
    ownerOnly: true,
    description: "Switch between public and private mode.",
    run: async ctx => {
      if (!(await ownerOnly(ctx, "mode"))) return;
      const mode = String(ctx.args || "").trim().toLowerCase();
      if (!mode) {
        await ctx.reply("🔐 Current mode: " + ctx.mode.toUpperCase() +
          "\nUsage: " + ctx.config.prefix + "mode public OR " + ctx.config.prefix + "mode private");
        return;
      }
      if (mode !== "public" && mode !== "private") {
        await ctx.reply("Choose either public or private.");
        return;
      }
      await ctx.setMode(mode);
      await ctx.reply("✅ " + ctx.config.name + " mode changed to " + mode.toUpperCase() + ".");
    }
  },
  {
    name: "public",
    category: "Bot Settings",
    ownerOnly: true,
    description: "Enable public mode.",
    run: async ctx => {
      if (!(await ownerOnly(ctx, "public mode"))) return;
      await ctx.setMode("public");
      await ctx.reply("🌐 Public mode enabled. Commands are available to users; owner commands remain protected.");
    }
  },
  {
    name: "private",
    category: "Bot Settings",
    ownerOnly: true,
    description: "Enable private mode.",
    run: async ctx => {
      if (!(await ownerOnly(ctx, "private mode"))) return;
      await ctx.setMode("private");
      await ctx.reply("🔒 Private mode enabled. Only the owner can run commands.");
    }
  },
  {
    name: "restart",
    category: "Bot Settings",
    ownerOnly: true,
    description: "Explain how to restart the process safely.",
    run: async ctx => {
      await ctx.reply("♻️ Restart FEI XMD from your terminal or process manager so the WhatsApp session can close cleanly.");
    }
  },
  settingsToggle("autoreact", "autoreact", {
    description: "Automatically react to incoming messages in this chat."
  }),
  {
    name: "reactmode",
    category: "Bot Settings",
    description: "Choose the emoji used by auto-reactions.",
    run: async ctx => {
      const { requireGroupAdmin } = await import("../lib/command-helpers.js");
      if (ctx.jid.endsWith("@g.us")) {
        if (!await requireGroupAdmin(ctx)) return;
      } else if (!(await ownerOnly(ctx, "auto-reactions"))) return;
      const emoji = String(ctx.args || "").trim();
      if (!emoji) {
        const settings = await ctx.features.getChatSettings(ctx.jid);
        await ctx.reply("Current reaction: " + settings.reactmode + "\nUsage: " + ctx.config.prefix + "reactmode ❤️");
        return;
      }
      if (emoji.length > 8 || /[\r\n]/.test(emoji)) {
        await ctx.reply("Use one emoji or a short emoji combination.");
        return;
      }
      await ctx.features.setChatSetting(ctx.jid, "reactmode", emoji);
      await ctx.reply("✅ Auto-reaction set to " + emoji + ".");
    }
  },
  {
    name: "reactkeys",
    category: "Bot Settings",
    description: "Limit auto-reactions to messages containing specific words.",
    run: async ctx => {
      const { requireGroupAdmin } = await import("../lib/command-helpers.js");
      if (ctx.jid.endsWith("@g.us")) {
        if (!await requireGroupAdmin(ctx)) return;
      } else if (!(await ownerOnly(ctx, "auto-reaction keywords"))) return;
      const settings = await ctx.features.getChatSettings(ctx.jid);
      const raw = String(ctx.args || "").trim();
      if (!raw) {
        await ctx.reply("Current keywords: " + ((settings.reactkeys || []).join(", ") || "All messages") +
          "\nUsage: " + ctx.config.prefix + "reactkeys word1, word2\nUse " +
          ctx.config.prefix + "reactkeys clear to remove the filter.");
        return;
      }
      const values = raw.toLowerCase() === "clear" ? [] :
        raw.split(",").map(value => value.trim().slice(0, 60)).filter(Boolean).slice(0, 20);
      await ctx.features.setChatSetting(ctx.jid, "reactkeys", values);
      await ctx.reply("✅ Auto-reaction keyword filter " +
        (values.length ? "set: " + values.join(", ") : "cleared; all messages can be reacted to.") + ".");
    }
  },
  settingsToggle("anticall", "anticall", {
    global: true,
    ownerOnly: true,
    description: "Reject incoming WhatsApp calls where the installed Baileys build supports rejection."
  }),
  {
    name: "prvset",
    category: "Bot Settings",
    ownerOnly: true,
    description: "Show the WhatsApp account's current privacy settings.",
    run: async ctx => {
      if (!(await ownerOnly(ctx, "WhatsApp privacy settings"))) return;
      if (typeof ctx.sock.fetchPrivacySettings !== "function") {
        await ctx.reply("This Baileys build does not expose privacy-setting reads.");
        return;
      }
      const settings = await ctx.sock.fetchPrivacySettings(true);
      await ctx.reply("🔒 WhatsApp privacy settings\n" +
        Object.entries(settings || {}).map(([key, value]) => "• " + key + ": " + String(value)).join("\n"));
    }
  },
  {
    name: "readreceipt",
    category: "Bot Settings",
    ownerOnly: true,
    description: "Enable or disable WhatsApp read receipts for the bot account.",
    run: async ctx => {
      if (!(await ownerOnly(ctx, "read receipts"))) return;
      const value = String(ctx.args || "").trim().toLowerCase();
      if (value !== "on" && value !== "off") {
        await ctx.reply("Usage: " + ctx.config.prefix + "readreceipt on/off");
        return;
      }
      await ctx.sock.updateReadReceiptsPrivacy(value === "on" ? "all" : "none");
      await ctx.reply("✅ Read receipts set to " + value + ".");
    }
  }
].filter(command => ["ban","unban","ownerinfo","settings","setprefix","mode","public","private","restart","autoreact","reactmode","reactkeys","anticall","prvset","readreceipt"].includes(command.name));
