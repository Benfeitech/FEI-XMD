import { downloadMediaMessage } from "@whiskeysockets/baileys";
import {
  getContextInfo, getQuotedKey, getQuotedMessage, getSelfJids, unwrapMessage
} from "../lib/utils.js";

function quotedParts(ctx) {
  const info = getContextInfo(ctx.msg.message);
  const message = (info && info.quotedMessage) || getQuotedMessage(ctx.msg);
  if (!info || !info.stanzaId || !message) return null;
  const key = getQuotedKey(ctx.msg, ctx.sock) || {
    remoteJid: ctx.jid,
    id: info.stanzaId,
    fromMe: Boolean(info.participant && getSelfJids(ctx.sock).includes(info.participant))
  };
  if (info.participant) key.participant = info.participant;
  return { info, message, key, wrapped: { key, message, messageTimestamp: ctx.msg.messageTimestamp } };
}

function isViewOnce(message) {
  let current = message;
  for (let depth = 0; depth < 8 && current; depth++) {
    if (current.viewOnceMessage || current.viewOnceMessageV2 || current.viewOnceMessageV2Extension) return true;
    if (current.ephemeralMessage?.message) current = current.ephemeralMessage.message;
    else if (current.documentWithCaptionMessage?.message) current = current.documentWithCaptionMessage.message;
    else break;
  }
  return false;
}

function mediaKind(message) {
  const body = unwrapMessage(message);
  if (body.imageMessage) return "image";
  if (body.videoMessage) return "video";
  if (body.audioMessage) return "audio";
  if (body.stickerMessage) return "sticker";
  if (body.documentMessage) return "document";
  return "";
}

async function downloadQuotedMedia(ctx, quoted) {
  return downloadMediaMessage(quoted.wrapped, "buffer", {}, {
    reuploadRequest: ctx.sock.updateMediaMessage
  });
}

export default [
  {
    name: "sendvv",
    category: "Media & Tools",
    description: "Resend a normal image or video as view-once.",
    run: async ctx => {
      const quoted = quotedParts(ctx);
      if (!quoted) {
        await ctx.reply("Reply to a normal image or video with " + ctx.config.prefix + "sendvv [optional caption].");
        return;
      }
      if (isViewOnce(quoted.message)) {
        await ctx.reply("🔒 View-once media cannot be retrieved or converted. Reply to a normal image or video instead.");
        return;
      }
      const kind = mediaKind(quoted.message);
      if (kind !== "image" && kind !== "video") {
        await ctx.reply("Only normal images and videos can be resent as view-once.");
        return;
      }
      let buffer;
      try {
        buffer = await downloadQuotedMedia(ctx, quoted);
        const body = unwrapMessage(quoted.message);
        const caption = String(ctx.args || (body.imageMessage && body.imageMessage.caption) ||
          (body.videoMessage && body.videoMessage.caption) || "").trim();
        const content = { [kind]: buffer, viewOnce: true };
        if (caption) content.caption = caption.slice(0, 1000);
        await ctx.send(content);
      } finally {
        // This command only needs the downloaded bytes until WhatsApp finishes sending them.
        if (Buffer.isBuffer(buffer)) buffer.fill(0);
      }
    }
  },
  {
    name: "vvinfo",
    category: "Media & Tools",
    description: "Show type and metadata for a replied-to message without opening its media.",
    run: async ctx => {
      const quoted = quotedParts(ctx);
      if (!quoted) {
        await ctx.reply("Reply to a message with " + ctx.config.prefix + "vvinfo.");
        return;
      }
      const viewOnce = isViewOnce(quoted.message);
      const body = unwrapMessage(quoted.message);
      const kind = mediaKind(quoted.message) || Object.keys(body)[0] || "message";
      const caption = body.imageMessage && body.imageMessage.caption ||
        body.videoMessage && body.videoMessage.caption ||
        body.documentMessage && body.documentMessage.caption || "";
      await ctx.reply("🔎 Message info\nType: " + kind.replace(/Message$/, "") +
        "\nView-once: " + (viewOnce ? "Yes" : "No") +
        "\nCaption: " + (caption ? String(caption).slice(0, 250) : "None") +
        (viewOnce ? "\n🔒 The media itself was not retrieved." : ""));
    }
  }
];
