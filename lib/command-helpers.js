import { isOwnerNumber } from "./owner-utils.js";

export function normalizeJid(value) {
  if (typeof value !== "string" || !value.includes("@")) return "";
  const [name, ...domain] = value.split("@");
  return name.split(":")[0] + "@" + domain.join("@");
}

export function numberFromJid(value) {
  return String(value || "").split("@")[0].split(":")[0].replace(/\D/g, "");
}

export function unwrapMessage(message) {
  let current = message;
  for (let depth = 0; depth < 8 && current; depth++) {
    if (current.ephemeralMessage?.message) current = current.ephemeralMessage.message;
    else if (current.viewOnceMessage?.message) current = current.viewOnceMessage.message;
    else if (current.viewOnceMessageV2?.message) current = current.viewOnceMessageV2.message;
    else if (current.viewOnceMessageV2Extension?.message) current = current.viewOnceMessageV2Extension.message;
    else if (current.documentWithCaptionMessage?.message) current = current.documentWithCaptionMessage.message;
    else if (current.deviceSentMessage?.message) current = current.deviceSentMessage.message;
    else break;
  }
  return current || {};
}

export function getContextInfo(message) {
  const value = unwrapMessage(message);
  for (const key of [
    "extendedTextMessage", "imageMessage", "videoMessage", "audioMessage",
    "documentMessage", "stickerMessage", "buttonsResponseMessage",
    "listResponseMessage", "templateButtonReplyMessage"
  ]) {
    if (value[key]?.contextInfo) return value[key].contextInfo;
  }
  return null;
}

export function getQuoted(ctx) {
  const info = getContextInfo(ctx.msg?.message);
  const message = info?.quotedMessage || null;
  if (!info?.stanzaId || !message) return null;
  const selfJids = [ctx.sock?.user?.id, ctx.sock?.user?.lid].map(normalizeJid).filter(Boolean);
  const participant = normalizeJid(info.participant || "");
  const key = {
    remoteJid: ctx.jid,
    id: String(info.stanzaId),
    fromMe: Boolean(participant && selfJids.includes(participant))
  };
  if (participant) key.participant = participant;
  return {
    info, message, key,
    wrapped: { key, message, messageTimestamp: ctx.msg?.messageTimestamp }
  };
}

export function getTargets(ctx, input = ctx.args) {
  const info = getContextInfo(ctx.msg?.message);
  const targets = new Set();
  for (const jid of (info?.mentionedJid || [])) {
    const normalized = normalizeJid(jid);
    if (normalized) targets.add(normalized);
  }
  if (!targets.size && info?.participant) {
    const normalized = normalizeJid(info.participant);
    if (normalized) targets.add(normalized);
  }
  for (const number of String(input || "").match(/\+?\d{8,15}/g) || []) {
    targets.add(number.replace(/\D/g, "") + "@s.whatsapp.net");
  }
  return [...targets];
}

export function messageText(message) {
  const value = unwrapMessage(message);
  return String(
    value.conversation ||
    value.extendedTextMessage?.text ||
    value.imageMessage?.caption ||
    value.videoMessage?.caption ||
    value.documentMessage?.caption ||
    value.audioMessage?.caption ||
    ""
  ).trim();
}

export function isViewOnce(message) {
  let current = message;
  for (let depth = 0; depth < 8 && current; depth++) {
    if (current.viewOnceMessage || current.viewOnceMessageV2 || current.viewOnceMessageV2Extension) return true;
    current = current.ephemeralMessage?.message || current.documentWithCaptionMessage?.message || null;
  }
  return false;
}

export async function requireGroupAdmin(ctx, { requireBotAdmin = false } = {}) {
  if (!String(ctx.jid || "").endsWith("@g.us")) {
    await ctx.reply("Use this command inside a WhatsApp group.");
    return null;
  }

  let group;
  try {
    group = await ctx.sock.groupMetadata(ctx.jid);
  } catch (error) {
    await ctx.reply("Could not load this group. Check the connection and try again.");
    return null;
  }

  const selfJids = [ctx.sock?.user?.id, ctx.sock?.user?.lid].map(normalizeJid).filter(Boolean);
  const sender = normalizeJid(ctx.senderJid || "");
  const senderParticipant = (group.participants || []).find(p => normalizeJid(p.id || p.jid) === sender);
  const senderIsAdmin = senderParticipant && (senderParticipant.admin === "admin" || senderParticipant.admin === "superadmin");
  const senderNumber = numberFromJid(sender);
  if (!ctx.owner && !senderIsAdmin && !isOwnerNumber(ctx.config, senderNumber)) {
    await ctx.reply("⛔ Only a group admin can use this command.");
    return null;
  }

  if (requireBotAdmin) {
    const botParticipant = (group.participants || []).find(p => selfJids.includes(normalizeJid(p.id || p.jid)));
    if (!(botParticipant && (botParticipant.admin === "admin" || botParticipant.admin === "superadmin"))) {
      await ctx.reply("⛔ FEI XMD must be a group admin to do that.");
      return null;
    }
  }
  return group;
}
