import {
  getContextInfo, getQuoted, getTargets, isViewOnce, messageText,
  numberFromJid, requireGroupAdmin, unwrapMessage
} from "../lib/command-helpers.js";

async function ownerOnly(ctx, action) {
  if (ctx.owner) return true;
  await ctx.reply("⛔ Only the bot owner can use " + (action || "this command") + ".");
  return false;
}

function featureToggle(name, setting, options = {}) {
  return {
    name,
    category: "Chat & Privacy",
    description: options.description || "Toggle " + name + " for this chat.",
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
      const current = await ctx.features.getChatSettings(target);
      if (raw !== "on" && raw !== "off") {
        await ctx.reply("🔐 " + name + ": " + (current[setting] ? "ON" : "OFF") +
          "\nUsage: " + ctx.config.prefix + name + " on/off");
        return;
      }
      const enabled = raw === "on";
      await ctx.features.setChatSetting(target, setting, enabled);
      await ctx.reply("✅ " + name + " " + (enabled ? "enabled." : "disabled.") +
        (options.note ? "\n" + options.note : ""));
    }
  };
}

export default [
  featureToggle("antidel", "antidel", {
    global: true,
    ownerOnly: true,
    description: "Enable anti-delete alerts across private chats and groups.",
    note: "Alerts cover messages observed while FEI XMD is online; already-missed deletions cannot be recovered."
  }),
  {
    name: "antidelete",
    category: "Chat & Privacy",
    description: "Enable anti-delete across every DM and group for this linked session, and choose where alerts are delivered.",
    run: async ctx => {
      if (!ctx.owner) {
        await ctx.reply("⛔ Only the bot owner can manage session-wide anti-delete.");
        return;
      }
      const prefix = ctx.config.prefix;
      const words = String(ctx.args || "").toLowerCase().split(/\s+/).filter(Boolean);
      const global = await ctx.features.getChatSettings("global");
      const targetLabel = target => target === "dm" ? "your DM" :
        target === "both" ? "your DM and the original chat" : "the chat where the deletion happened";
      const target = value => value === "group" ? "chat" : value;
      const help = () =>
        "🗑️ *ANTIDELETE*\n" +
        "• Status across all DMs and groups: " + (global.antidel ? "ON ✅" : "OFF 🔕") + "\n" +
        "• Delivery: " + targetLabel(String(global.deltarget || "chat")) + "\n\n" +
        "*Usage*\n" +
        "• " + prefix + "antidelete on | off  → enable/disable across this session\n" +
        "• " + prefix + "antidelete dm  → alerts to your DM\n" +
        "• " + prefix + "antidelete group  → alerts in the original chat\n" +
        "• " + prefix + "antidelete both  → both locations\n" +
        "• " + prefix + "antidelete on dm  → enable everywhere and set delivery\n\n" +
        "_On/off applies to every private chat and group handled by this linked FEI XMD session._";
      if (!words.length) return ctx.reply(help());
      const applied = [];
      for (const word of words) {
        if (word === "on" || word === "off") {
          await ctx.features.setChatSetting("global", "antidel", word === "on");
          applied.push("anti-delete across all DMs/groups → " + word.toUpperCase());
          continue;
        }
        if (["dm", "group", "chat", "both"].includes(word)) {
          const value = target(word);
          await ctx.features.setChatSetting("global", "deltarget", value);
          applied.push("delivery → " + targetLabel(value));
          continue;
        }
        return ctx.reply("❓ Unknown option: *" + word + "*\n\n" + help());
      }
      const nextGlobal = await ctx.features.getChatSettings("global");
      await ctx.reply("✅ " + applied.join("\n✅ ") + "\n\n" +
        "Status across all DMs/groups: " + (nextGlobal.antidel ? "ON ✅" : "OFF 🔕") +
        "\nDelivery: " + targetLabel(String(nextGlobal.deltarget || "chat")) + "\n\n" +
        "Alerts require FEI XMD to have received the original message before it was deleted.");
    }
  },
  featureToggle("antiedit", "antiedit", {
    description: "Notify when a cached message is edited while FEI XMD is online."
  }),
  {
    name: "banchecker",
    category: "Chat & Privacy",
    description: "Check the WhatsApp ban status of a phone number.",
    run: async ctx => {
      const phoneNumber = String(ctx.args || "").replace(/\D/g, "");
      if (!/^\d{8,15}$/.test(phoneNumber)) {
        await ctx.reply("Usage: " + ctx.config.prefix + "banchecker 2349012345678\nInclude the country code.");
        return;
      }
      await ctx.reply("🛡️ _Checking the WhatsApp account status. Please wait._", false);
      let response;
      try {
        response = await fetch("https://benfeitech.com/api/ban-check", {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({ phoneNumber }),
          signal: AbortSignal.timeout(30000)
        });
      } catch (error) {
        throw new Error(error?.name === "TimeoutError"
          ? "The verification API timed out. Please try again."
          : "The verification API could not be reached. Try again later.");
      }
      let payload;
      try {
        payload = await response.json();
      } catch {
        throw new Error("The verification API returned an invalid response.");
      }
      if (!response.ok) throw new Error(String(payload?.error || "The verification API returned HTTP " + response.status).slice(0, 200));
      const status = String(payload?.status || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
      const label = status === "banned" ? "❌ *BANNED*" :
        ["not_banned", "notbanned", "clear", "active", "not_blocked"].includes(status) ? "✅ *NOT BANNED*" : "";
      if (!label) throw new Error("The API returned an unrecognized account status, so no conclusion was reported.");
      await ctx.reply("╭━━〔 📱 *WHATSAPP BAN CHECK* 〕━━┈⊷\n" +
        "┃ ✧ *NUMBER:* +" + String(payload.phoneNumber || phoneNumber).replace(/\D/g, "") + "\n" +
        "┃ ✧ *STATUS:* " + label + "\n" +
        "┃ ✧ *CHECKED AT:* " + String(payload.checkedAt || "Not provided by API") + "\n" +
        "╰━━━━━━━━━━━━┈⊷\n\n⚡ *POWERED BY BENFEI TECH*", false);
    }
  },
  {
    name: "pollres",
    category: "Chat & Privacy",
    description: "Show cached results for a replied-to poll.",
    run: async ctx => {
      const quoted = getQuoted(ctx);
      if (!quoted) {
        await ctx.reply("Reply to a poll message with " + ctx.config.prefix + "pollres.");
        return;
      }
      const poll = ctx.getCachedPoll ? ctx.getCachedPoll(ctx.jid, quoted.key.id) : null;
      if (!poll) {
        await ctx.reply("Poll results are available only for polls and votes received while FEI XMD was online.");
        return;
      }
      try {
        const { getAggregateVotesInPollMessage } = await import("@whiskeysockets/baileys");
        const aggregate = getAggregateVotesInPollMessage({
          message: poll.msg.message,
          pollUpdates: poll.updates || []
        }, ctx.sock.user?.id);
        const options = Array.isArray(aggregate?.options) ? aggregate.options : [];
        if (!options.length) {
          await ctx.reply("No poll votes have been cached yet. Check the poll in WhatsApp for live totals.");
          return;
        }
        await ctx.reply("📊 Poll results\n" + options.map(option => {
          const voters = Array.isArray(option.voters) ? option.voters.length : Number(option.votes || 0);
          return "• " + String(option.name || "Option") + ": " + voters;
        }).join("\n"));
      } catch {
        await ctx.reply("Could not calculate cached poll results. WhatsApp still shows the live poll totals.");
      }
    }
  },
  {
    name: "unsend",
    category: "Chat & Privacy",
    description: "Delete a replied-to message sent by the bot.",
    run: async ctx => {
      if (!(await ownerOnly(ctx, "unsend"))) return;
      const quoted = getQuoted(ctx);
      if (!quoted || !quoted.key.fromMe) {
        await ctx.reply("Reply to a message sent by FEI XMD with " + ctx.config.prefix + "unsend.");
        return;
      }
      await ctx.sock.sendMessage(ctx.jid, { delete: quoted.key });
      await ctx.reply("✅ Delete request sent.");
    }
  },
  ...[
    ["pin", true, "Pin this chat in WhatsApp."],
    ["unpin", false, "Unpin this chat in WhatsApp."],
    ["archive", true, "Archive the current chat."],
    ["unarchive", false, "Unarchive the current chat."],
    ["unmutechat", null, "Unmute the current chat."],
    ["readchat", true, "Mark the current chat as read."],
    ["unreadchat", false, "Mark the current chat as unread."]
  ].map(([name, value, description]) => ({
    name,
    category: "Chat & Privacy",
    description,
    run: async ctx => {
      if (!(await ownerOnly(ctx, name))) return;
      let action;
      if (name === "pin" || name === "unpin") action = { pin: value };
      else if (name === "archive" || name === "unarchive") action = { archive: value, lastMessages: [ctx.msg] };
      else if (name === "unmutechat") action = { mute: null };
      else action = { markRead: value, lastMessages: [ctx.msg] };
      await ctx.sock.chatModify(action, ctx.jid);
      await ctx.reply("✅ " + description);
    }
  })),
  {
    name: "star",
    category: "Chat & Privacy",
    description: "Star a replied-to message.",
    run: async ctx => {
      if (!(await ownerOnly(ctx, "message starring"))) return;
      const quoted = getQuoted(ctx);
      if (!quoted) {
        await ctx.reply("Reply to a message with " + ctx.config.prefix + "star.");
        return;
      }
      await ctx.sock.star(ctx.jid, [{ id: quoted.key.id, fromMe: quoted.key.fromMe }], true);
      await ctx.reply("⭐ Star request sent.");
    }
  },
  {
    name: "unstar",
    category: "Chat & Privacy",
    description: "Unstar a replied-to message.",
    run: async ctx => {
      if (!(await ownerOnly(ctx, "message starring"))) return;
      const quoted = getQuoted(ctx);
      if (!quoted) {
        await ctx.reply("Reply to a message with " + ctx.config.prefix + "unstar.");
        return;
      }
      await ctx.sock.star(ctx.jid, [{ id: quoted.key.id, fromMe: quoted.key.fromMe }], false);
      await ctx.reply("⭐ Unstar request sent.");
    }
  },
  {
    name: "forward",
    category: "Chat & Privacy",
    description: "Forward a replied-to normal message into the current chat.",
    run: async ctx => {
      const quoted = getQuoted(ctx);
      if (!quoted) {
        await ctx.reply("Reply to a message with " + ctx.config.prefix + "forward.");
        return;
      }
      if (isViewOnce(quoted.message)) {
        await ctx.reply("🔒 View-once messages cannot be forwarded by this command.");
        return;
      }
      await ctx.sock.sendMessage(ctx.jid, { forward: quoted.wrapped });
      await ctx.reply("✅ Forward request sent.");
    }
  },
  {
    name: "mutechat",
    category: "Chat & Privacy",
    description: "Mute the current chat for 8h, 24h, 7d, or forever.",
    run: async ctx => {
      if (!(await ownerOnly(ctx, "chat muting"))) return;
      const value = String(ctx.args || "8h").trim().toLowerCase();
      const durations = { "8h": 8 * 60 * 60 * 1000, "24h": 24 * 60 * 60 * 1000, "7d": 7 * 24 * 60 * 60 * 1000, forever: 20 * 365 * 24 * 60 * 60 * 1000 };
      if (!Object.prototype.hasOwnProperty.call(durations, value)) {
        await ctx.reply("Usage: " + ctx.config.prefix + "mutechat 8h/24h/7d/forever");
        return;
      }
      await ctx.sock.chatModify({ mute: Date.now() + durations[value] }, ctx.jid);
      await ctx.reply("🔕 Chat mute request sent (" + value + ").");
    }
  },
  {
    name: "disappear",
    category: "Chat & Privacy",
    description: "Set disappearing messages to 24h, 7d, 90d, or off.",
    run: async ctx => {
      const value = String(ctx.args || "").trim().toLowerCase();
      const durations = { "24h": 86400, "7d": 604800, "90d": 7776000, off: 0 };
      if (!Object.prototype.hasOwnProperty.call(durations, value)) {
        await ctx.reply("Usage: " + ctx.config.prefix + "disappear 24h/7d/90d/off");
        return;
      }
      if (ctx.jid.endsWith("@g.us")) {
        if (!await requireGroupAdmin(ctx, { requireBotAdmin: true })) return;
        await ctx.sock.groupToggleEphemeral(ctx.jid, durations[value]);
      } else {
        if (!(await ownerOnly(ctx, "disappearing messages"))) return;
        await ctx.sock.sendMessage(ctx.jid, { disappearingMessagesInChat: durations[value] });
      }
      await ctx.reply("✅ Disappearing-message setting request sent: " + value + ".");
    }
  },
  ...["block", "unblock"].map(action => ({
    name: action,
    category: "Chat & Privacy",
    description: (action === "block" ? "Block" : "Unblock") + " a mentioned, replied-to, or specified contact.",
    run: async ctx => {
      if (!(await ownerOnly(ctx, "contact " + action))) return;
      const targets = getTargets(ctx).filter(target => target !== normalizeSafe(ctx.sock?.user?.id));
      if (!targets.length) {
        await ctx.reply("Usage: " + ctx.config.prefix + action + " 2348012345678 (or mention/reply to the contact)");
        return;
      }
      const chosen = targets.slice(0, 5);
      for (const target of chosen) await ctx.sock.updateBlockStatus(target, action);
      await ctx.reply("✅ " + action + " request sent for " + chosen.map(numberFromJid).map(n => "@" + n).join(", ") + ".");
    }
  }))
].filter(command => ["antiedit","banchecker","pollres","unsend","pin","unpin","archive","unarchive","unmutechat","readchat","unreadchat","star","unstar","forward","mutechat","disappear","block","unblock"].includes(command.name));

function normalizeSafe(value) {
  const jid = String(value || "");
  if (!jid.includes("@")) return "";
  return jid.split("@")[0].split(":")[0] + "@" + jid.split("@").slice(1).join("@");
}
