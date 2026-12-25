import { getKnownOnlineJids } from "../lib/presence-tracker.js";

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function normalizeJid(value) {
  return String(value || "").trim().toLowerCase().replace(/^(\d+):\d+@/, "$1@");
}
function numberFromJid(value) {
  return String(value || "").split("@")[0].split(":")[0].replace(/\D/g, "");
}
function participantJid(participant) {
  return normalizeJid(participant && (participant.id || participant.jid || participant.lid || participant.phoneNumber || participant.pn));
}
function isAdmin(participant) {
  return Boolean(participant && (participant.admin === "admin" || participant.admin === "superadmin" || participant.isAdmin));
}
function getContextInfo(message) {
  let current = message;
  for (let depth = 0; current && depth < 8; depth += 1) {
    for (const key of ["extendedTextMessage", "imageMessage", "videoMessage", "documentMessage", "stickerMessage", "buttonsResponseMessage", "listResponseMessage"]) {
      if (current[key]?.contextInfo) return current[key].contextInfo;
    }
    current = current.ephemeralMessage?.message || current.viewOnceMessage?.message ||
      current.viewOnceMessageV2?.message || current.documentWithCaptionMessage?.message;
  }
  return {};
}
async function getMetadata(ctx) {
  if (!String(ctx.jid || "").endsWith("@g.us")) throw new Error("This command only works inside a WhatsApp group.");
  return ctx.sock.groupMetadata(ctx.jid);
}
async function requireGroupAdmin(ctx, { requireBotAdmin = true, silent = false } = {}) {
  let metadata;
  try { metadata = await getMetadata(ctx); }
  catch (error) {
    if (!silent) await ctx.reply(error.message || "Could not read group information.");
    return null;
  }
  const participants = metadata.participants || [];
  const sender = normalizeJid(ctx.senderJid);
  const senderIsAdmin = Boolean(ctx.owner) || participants.some(p => isAdmin(p) && participantJid(p) === sender);
  const selfIds = [ctx.sock.user?.id, ctx.sock.user?.lid].map(normalizeJid).filter(Boolean);
  const botIsAdmin = participants.some(p => isAdmin(p) && selfIds.includes(participantJid(p)));
  if (!senderIsAdmin) {
    if (!silent) await ctx.reply("Only group admins or the bot owner can use this command.");
    return null;
  }
  if (requireBotAdmin && !botIsAdmin) {
    if (!silent) await ctx.reply("Please make the bot a group admin before using this command.");
    return null;
  }
  return { metadata, participants, botIsAdmin };
}
function getTargets(ctx, includeNumbers = true) {
  const info = getContextInfo(ctx.msg?.message);
  const targets = new Set((info.mentionedJid || []).map(normalizeJid).filter(Boolean));
  if (info.participant) targets.add(normalizeJid(info.participant));
  const digits = includeNumbers ? String(ctx.args || "").match(/\+?\d[\d\s().-]{6,}\d/g) || [] : [];
  for (const value of digits) {
    const phone = value.replace(/\D/g, "");
    if (phone.length >= 8 && phone.length <= 15) targets.add(phone + "@s.whatsapp.net");
  }
  return [...targets].filter(jid => jid.includes("@"));
}
function safeText(value, max) {
  return String(value || "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
}

async function updateParticipants(ctx, action) {
  const group = await requireGroupAdmin(ctx);
  if (!group) return;
  const targets = getTargets(ctx, true);
  if (action === "add" && !targets.length) {
    await ctx.reply("Usage: " + ctx.config.prefix + "add 2348012345678 (country code included, digits only).");
    return;
  }
  if (!targets.length) {
    await ctx.reply("Mention the target, reply to their message, or provide an international phone number.");
    return;
  }
  const result = await ctx.sock.groupParticipantsUpdate(ctx.jid, targets, action);
  const lines = Array.isArray(result)
    ? result.map(item => String(item.jid || "participant") + ": " + String(item.status || "requested")).join("\n")
    : "WhatsApp accepted the group action request.";
  await ctx.reply("✅ " + action.charAt(0).toUpperCase() + action.slice(1) + " request processed.\n" + lines, true, false);
}


const DEFAULT_WELCOME_MESSAGE = "╭━━〔 🎉 WELCOME ABOARD 〕━━┈⊷\n┃ Hey {user}, welcome to *{group}*!\n┃ Make yourself at home, read the rules, and enjoy the vibe. ✨\n╰━━━━━━━━━━━━━━━━━━┈⊷";
const DEFAULT_GOODBYE_MESSAGE = "╭━━〔 👋 FAREWELL 〕━━┈⊷\n┃ {user} has left *{group}*.\n┃ Wishing them all the best ahead. 💫\n╰━━━━━━━━━━━━━━━━━━┈⊷";

function greetingCommand(name, settingKey, messageKey, defaultMessage) {
  return {
    name,
    category: "Group",
    description: "View, enable, disable, or customize the group's " + name + " message.",
    run: async ctx => {
      if (!String(ctx.jid || "").endsWith("@g.us")) {
        return ctx.reply("Use " + ctx.config.prefix + name + " inside a WhatsApp group.");
      }
      const raw = String(ctx.args || "").trim();
      const settings = await ctx.features.getChatSettings(ctx.jid);
      const currentMessage = String(settings[messageKey] || defaultMessage);
      if (!raw) {
        return ctx.reply(
          "╭━━〔 💬 " + name.toUpperCase() + " MESSAGE 〕━━┈⊷\n" +
          "┃ Status: " + (settings[settingKey] === false ? "OFF 🔕" : "ON ✅") + "\n" +
          "┃ Current message:\n" + currentMessage + "\n" +
          "╰━━━━━━━━━━━━━━━━━━┈⊷\n\n" +
          "Set a custom message: " + ctx.config.prefix + name + " your message\n" +
          "Placeholders: {user}, {group}, {number}\n" +
          "Enable/disable: " + ctx.config.prefix + name + " on/off\n" +
          "Restore default: " + ctx.config.prefix + name + " reset"
        );
      }

      const action = raw.toLowerCase();
      const { requireGroupAdmin } = await import("../lib/command-helpers.js");
      if (!await requireGroupAdmin(ctx, { requireBotAdmin: false })) return;
      if (action === "on" || action === "off") {
        await ctx.features.setChatSetting(ctx.jid, settingKey, action === "on");
        return ctx.reply("✅ " + name + " messages are now " + (action === "on" ? "ON." : "OFF."));
      }
      if (action === "reset" || action === "default") {
        await ctx.features.setChatSetting(ctx.jid, messageKey, "");
        await ctx.features.setChatSetting(ctx.jid, settingKey, true);
        return ctx.reply("✅ " + name + " message restored to the default and enabled.");
      }
      const message = raw
        .replace(/\r/g, "")
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
        .trim()
        .slice(0, 1200);
      if (!message) return ctx.reply("Enter a non-empty custom message.");
      await ctx.features.setChatSetting(ctx.jid, messageKey, message);
      await ctx.features.setChatSetting(ctx.jid, settingKey, true);
      await ctx.reply("✅ Custom " + name + " message saved and enabled. Placeholders: {user}, {group}, {number}.");
    }
  };
}

export default [
  greetingCommand("welcome", "welcome", "welcomeMessage", DEFAULT_WELCOME_MESSAGE),
  greetingCommand("goodbye", "goodbye", "goodbyeMessage", DEFAULT_GOODBYE_MESSAGE),
  {
    name: "groupinfo", category: "Group", description: "Show group metadata.",
    run: async ctx => {
      const metadata = await getMetadata(ctx);
      const participants = metadata.participants || [];
      await ctx.reply("👥 Group information\n📌 Name: " + (metadata.subject || "Unnamed group") +
        "\n🆔 ID: " + ctx.jid +
        "\n👤 Members: " + participants.length +
        "\n🛡️ Admins: " + participants.filter(isAdmin).length +
        "\n📝 Description: " + (metadata.desc || "No description"));
    }
  },
  {
    name: "groupjid",
    category: "Group",
    description: "Get the JID of the current WhatsApp group or resolve a group invite link.",
    run: async ctx => {
      const raw = String(ctx.args || "").trim();
      let jid = "";
      let subject = "";

      if (raw) {
        const direct = raw.match(/[0-9-]+@g\.us/i);
        if (direct) {
          jid = direct[0];
        } else {
          const invite = raw.match(/chat\.whatsapp\.com\/([A-Za-z0-9_-]+)/i);
          if (invite && typeof ctx.sock.groupGetInviteInfo === "function") {
            try {
              const metadata = await ctx.sock.groupGetInviteInfo(invite[1]);
              jid = String(metadata?.id || metadata?.jid || "");
              subject = String(metadata?.subject || "");
            } catch {
              await ctx.reply("❌ I couldn't resolve that group invite link. Make sure the link is valid and still active.");
              return;
            }
          } else {
            await ctx.reply("Usage: .groupjid inside a group, or .groupjid <group invite link>.");
            return;
          }
        }
      } else {
        jid = String(ctx.jid || "").trim();
      }

      if (!jid.endsWith("@g.us")) {
        await ctx.reply("👥 Use .groupjid inside a WhatsApp group, or provide a valid group invite link.");
        return;
      }

      if (!subject && !raw && typeof ctx.sock.groupMetadata === "function") {
        try {
          const metadata = await ctx.sock.groupMetadata(jid);
          subject = String(metadata?.subject || "");
        } catch {}
      }

      await ctx.reply(
        "👥 *WhatsApp Group JID*" +
        (subject ? "\n📌 Group: " + subject : "") +
        "\n\n🆔 " + jid,
        false,
        false
      );
    }
  },
  {
    name: "getgcpp", category: "Group", description: "Fetch the current group's profile picture.",
    run: async ctx => {
      if (!String(ctx.jid || "").endsWith("@g.us")) return ctx.reply("Use this command inside a WhatsApp group.");
      if (typeof ctx.sock.profilePictureUrl !== "function") return ctx.reply("This Baileys build does not expose group profile-picture lookup.");
      try {
        const url = await ctx.sock.profilePictureUrl(ctx.jid, "image");
        if (!url) return ctx.reply("This group does not currently expose a profile picture.");
        await ctx.send({ image: { url }, caption: "📷 *GROUP PROFILE PICTURE*" }, false, false);
      } catch {
        await ctx.reply("I couldn't fetch this group's profile picture. It may be hidden by WhatsApp privacy settings.");
      }
    }
  },
  {
    name: "onlineusers", category: "Group", description: "List recently observed online members of the current group.",
    run: async ctx => {
      const metadata = await getMetadata(ctx);
      const participants = (metadata.participants || []).map(participant => ({ participant, jid: participantJid(participant) })).filter(item => item.jid);
      if (typeof ctx.sock.presenceSubscribe === "function") {
        for (let offset = 0; offset < participants.length; offset += 25) {
          await Promise.allSettled(participants.slice(offset, offset + 25).map(item => ctx.sock.presenceSubscribe(item.jid)));
          if (offset + 25 < participants.length) await wait(100);
        }
        await wait(1200);
      }
      const online = new Set(getKnownOnlineJids(participants.map(item => item.jid), Date.now(), ctx.sessionId || "primary"));
      const seen = participants.filter(item => online.has(normalizeJid(item.jid)));
      if (!seen.length) return ctx.send({ text: "🟢 *ONLINE USERS*\n\nNo recently online users were detected." }, false, false);
      const lines = seen.map((item, index) => (index + 1) + ". @" + numberFromJid(item.jid));
      await ctx.send({ text: "🟢 *ONLINE USERS*\n👥 Online now: *" + seen.length + " / " + participants.length + "*\n\n" + lines.join("\n"), mentions: seen.map(item => item.jid) }, false, false);
    }
  },
  {
    name: "admins", category: "Group", description: "Mention the group admins.",
    run: async ctx => {
      const metadata = await getMetadata(ctx);
      const admins = (metadata.participants || []).filter(isAdmin);
      if (!admins.length) return ctx.reply("No group admins were found.");
      const mentions = admins.map(participantJid).filter(Boolean);
      await ctx.send({ text: "🛡️ Admins in " + (metadata.subject || "this group") + "\n\n" + admins.map((p,i) => (i+1) + ". @" + numberFromJid(participantJid(p))).join("\n"), mentions }, true, false);
    }
  },
  {
    name: "tagall", aliases: ["hidetag", "tag", "👋"], hiddenAliases: ["hidetag", "tag", "👋"],
    category: "Group", description: "Mention all group members or send a hidden tag.",
    run: async ctx => {
      const emojiEdit = ctx.msg?.__feiEmojiTag === true;
      const group = await requireGroupAdmin(ctx, {
        requireBotAdmin: false,
        silent: emojiEdit
      });
      if (!group) return;
      const mentions = group.participants.map(participantJid).filter(Boolean);
      if (!mentions.length) {
        if (!emojiEdit) await ctx.reply("No group participants were found.");
        return;
      }
      const hidden = ["hidetag", "tag", "👋"].includes(ctx.command);
      const prefixText = String(ctx.args || "").trim() || (hidden ? "📢" : "📢 Attention everyone!");
      const mentionLines = hidden ? "‎" : group.participants.map(p => "@" + numberFromJid(participantJid(p))).join(" ");

      if (emojiEdit) {
        const originalKey = ctx.msg.__feiOriginalKey || ctx.msg.key;
        if (!originalKey?.fromMe) return;
        // Edit the triggering message in place; do not create a second message.
        try {
          await ctx.sendPlain({
            text: prefixText + "\n‎",
            mentions,
            edit: originalKey
          }, false);
        } catch (error) {
          console.warn("Emoji group-tag edit failed:", error?.message || error);
        }
        return;
      }

      await ctx.send({ text: hidden ? prefixText + "\n‎" : prefixText + "\n\n" + mentionLines, mentions }, true, false);
    }
  },
  {
    name: "link", category: "Group", description: "Get the group invite link.",
    run: async ctx => {
      const group = await requireGroupAdmin(ctx);
      if (!group) return;
      const code = await ctx.sock.groupInviteCode(ctx.jid);
      await ctx.reply("🔗 Group invite link:\nhttps://chat.whatsapp.com/" + code, true, false);
    }
  },
  {
    name: "revoke", aliases: ["resetlink"], category: "Group", description: "Reset the group invite link.",
    run: async ctx => {
      const group = await requireGroupAdmin(ctx);
      if (!group) return;
      await ctx.sock.groupRevokeInvite(ctx.jid);
      await ctx.reply("✅ The group invite link has been reset.", true, false);
    }
  },
  { name: "kick", aliases: ["remove"], category: "Group", description: "Remove group participants.", run: async ctx => updateParticipants(ctx, "remove") },
  { name: "add", category: "Group", description: "Add participants by international phone number.", run: async ctx => updateParticipants(ctx, "add") },
  { name: "promote", category: "Group", description: "Promote a participant to admin.", run: async ctx => updateParticipants(ctx, "promote") },
  { name: "demote", category: "Group", description: "Demote a participant from admin.", run: async ctx => updateParticipants(ctx, "demote") },
  {
    name: "groupname", aliases: ["setname"], category: "Group", description: "Change the group name.",
    run: async ctx => {
      if (!ctx.args) return ctx.reply("Usage: " + ctx.config.prefix + ctx.command + " New group name");
      const group = await requireGroupAdmin(ctx);
      if (!group) return;
      await ctx.sock.groupUpdateSubject(ctx.jid, safeText(ctx.args, 100));
      await ctx.reply("✅ Group name updated.", true, false);
    }
  },
  {
    name: "groupdesc", aliases: ["setdesc"], category: "Group", description: "Change the group description.",
    run: async ctx => {
      if (!ctx.args) return ctx.reply("Usage: " + ctx.config.prefix + ctx.command + " New group description");
      const group = await requireGroupAdmin(ctx);
      if (!group) return;
      await ctx.sock.groupUpdateDescription(ctx.jid, safeText(ctx.args, 2048));
      await ctx.reply("✅ Group description updated.", true, false);
    }
  },
  {
    name: "close", category: "Group", description: "Allow only admins to send group messages.",
    run: async ctx => {
      const group = await requireGroupAdmin(ctx);
      if (!group) return;
      await ctx.sock.groupSettingUpdate(ctx.jid, "announcement");
      await ctx.reply("🔒 Group closed. Only admins can send messages now.", true, false);
    }
  },
  {
    name: "open", category: "Group", description: "Allow all members to send group messages.",
    run: async ctx => {
      const group = await requireGroupAdmin(ctx);
      if (!group) return;
      await ctx.sock.groupSettingUpdate(ctx.jid, "not_announcement");
      await ctx.reply("🔓 Group opened. All members can send messages now.", true, false);
    }
  },
  {
    name: "leave", category: "Group", description: "Make the bot leave the current group.",
    run: async ctx => {
      if (!String(ctx.jid || "").endsWith("@g.us")) return ctx.reply("Use " + ctx.config.prefix + "leave inside a group chat.");
      const group = await requireGroupAdmin(ctx, { requireBotAdmin: false });
      if (!group) return;
      await ctx.reply("👋 Leaving this group now.", true, false);
      await ctx.sock.groupLeave(ctx.jid);
    }
  }
].filter(command => ["onlineusers"].includes(command.name));
