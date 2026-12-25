import {
  AUDIO_STICKER_MAX_SECONDS,
  createStickerBuffer,
  downloadAudioStickerMedia,
  isAnimatedWebp,
  sendAudioSticker
} from "../lib/audio-sticker.js";
import {
  getContextInfo,
  getQuotedKey,
  getQuotedMessage,
  getSelfJids,
  unwrapMessage
} from "../lib/utils.js";

const sessions = new Map();
const SESSION_SECONDS = 60;
const MAX_INPUT_BYTES = 16 * 1024 * 1024;

function containsViewOnce(message) {
  let current = message;
  for (let depth = 0; depth < 8 && current; depth += 1) {
    if (current.viewOnceMessage || current.viewOnceMessageV2 || current.viewOnceMessageV2Extension) {
      return true;
    }
    current = current.ephemeralMessage?.message ||
      current.documentWithCaptionMessage?.message ||
      current.editedMessage?.message;
    if (!current) break;
  }
  return false;
}

function mediaSeconds(value) {
  let raw = value;
  if (raw && typeof raw.toNumber === "function") raw = raw.toNumber();
  else if (raw && typeof raw === "object" && typeof raw.low === "number") {
    raw = Number(raw.low);
  }
  const seconds = Number(raw);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
}

function mediaSize(value) {
  let raw = value?.fileLength;
  if (raw && typeof raw.toNumber === "function") raw = raw.toNumber();
  else if (typeof raw === "bigint") raw = Number(raw);
  const size = Number(raw);
  return Number.isFinite(size) && size > 0 ? size : 0;
}

function detectMedia(message) {
  if (!message) return null;
  const viewOnce = containsViewOnce(message);
  const body = unwrapMessage(message);
  const candidates = [
    ["videoMessage", "video"],
    ["imageMessage", "image"],
    ["stickerMessage", "sticker"],
    ["audioMessage", "audio"],
    ["documentMessage", "document"]
  ];

  for (const [field, kind] of candidates) {
    const media = body?.[field];
    if (!media) continue;
    const mimetype = String(media.mimetype || "").toLowerCase();
    let detected = kind;
    if (kind === "document") {
      if (mimetype.startsWith("video/")) detected = "video";
      else if (mimetype.startsWith("image/")) detected = "image";
      else if (mimetype.startsWith("audio/")) detected = "audio";
      else continue;
    }
    return {
      kind: detected,
      media,
      mimetype,
      seconds: mediaSeconds(media.seconds),
      size: mediaSize(media),
      viewOnce
    };
  }
  return null;
}

function isVisual(media) {
  return Boolean(media && ["video", "image", "sticker"].includes(media.kind));
}

function audioExtension(media) {
  const mime = String(media?.mimetype || "").toLowerCase();
  if (/ogg|opus/.test(mime)) return "ogg";
  if (/mp4|m4a/.test(mime)) return "m4a";
  if (/aac/.test(mime)) return "aac";
  if (/wav/.test(mime)) return "wav";
  if (/webm/.test(mime)) return "webm";
  if (/3gpp|3gp/.test(mime)) return "3gp";
  return "mp3";
}

function createQuotedTarget(ctx, info, quotedMessage, descriptor) {
  if (!info?.stanzaId || !quotedMessage || !descriptor) return null;
  const key = getQuotedKey(ctx.msg, ctx.sock) || {
    remoteJid: ctx.jid,
    id: info.stanzaId,
    fromMe: Boolean(info.participant && getSelfJids(ctx.sock).includes(info.participant))
  };
  if (info.participant) key.participant = info.participant;
  return {
    wrapped: {
      key,
      message: quotedMessage,
      messageTimestamp: ctx.msg?.messageTimestamp
    },
    descriptor
  };
}

function clearSession(key) {
  const current = sessions.get(key);
  if (current?.timer) clearTimeout(current.timer);
  sessions.delete(key);
}

function sessionKey(ctx) {
  return [
    String(ctx.sessionId || "default"),
    String(ctx.jid || ""),
    String(ctx.senderJid || "unknown")
  ].join(":");
}

function parsePack(raw) {
  const defaults = { packName: "FEI XMD AUDIO", author: "BENFEI TECH" };
  if (!String(raw || "").includes("|")) return defaults;
  const [pack, author] = String(raw).split("|");
  return {
    packName: String(pack || defaults.packName).trim().slice(0, 64) || defaults.packName,
    author: String(author || defaults.author).trim().slice(0, 64) || defaults.author
  };
}

async function safeReact(ctx, emoji) {
  try {
    if (typeof ctx.react === "function") await ctx.react(emoji);
  } catch {}
}

async function downloadTarget(ctx, target) {
  if (!target?.wrapped) throw new Error("The selected WhatsApp media message could not be resolved.");
  if (target.descriptor?.size > MAX_INPUT_BYTES) {
    throw new Error("This file is too large. Send media under 16 MB.");
  }
  const result = await downloadAudioStickerMedia(ctx.sock, target.wrapped, ctx.logger);
  const buffer = Buffer.isBuffer(result) ? result : Buffer.from(result || []);
  if (!buffer.length) throw new Error("The media download was empty. Please try again.");
  if (buffer.length > MAX_INPUT_BYTES) throw new Error("This file is too large. Send media under 16 MB.");
  return buffer;
}

function activeSessionMessage(session) {
  const remaining = Math.max(1, Math.ceil((session.expiresAt - Date.now()) / 1000));
  return "⏳ *AUDIO STICKER SESSION ACTIVE (" + remaining + " SECONDS LEFT)*\n\n" +
    "Reply to an *MP3 / voice note* with *.audsticker* to attach its sound.\n" +
    "Maximum audio duration: *" + AUDIO_STICKER_MAX_SECONDS + " seconds*.\n" +
    "Type *.audsticker cancel* to cancel this session.";
}

export default {
  name: "audsticker",
  aliases: ["audiosticker", "saudio"],
  category: "Media & Tools",
  description: "Turn a short video into a sound sticker, or add audio to a photo/sticker.",
  noReaction: true,

  run: async ctx => {
    const raw = String(ctx.args || "").trim();
    const key = sessionKey(ctx);
    const session = sessions.get(key);

    if (/^(cancel|stop|batal)$/i.test(raw)) {
      if (!session) {
        await ctx.reply("⚠️ There is no active Audio Sticker session.");
        return;
      }
      clearSession(key);
      await safeReact(ctx, "✅");
      await ctx.reply("✅ Audio Sticker session cancelled.");
      return;
    }

    const ownDescriptor = detectMedia(ctx.msg?.message);
    const contextInfo = getContextInfo(ctx.msg?.message) || {};
    const quotedMessage = contextInfo.quotedMessage || getQuotedMessage(ctx.msg);
    const quotedDescriptor = detectMedia(quotedMessage);
    const ownTarget = ownDescriptor ? { wrapped: ctx.msg, descriptor: ownDescriptor } : null;
    const quotedTarget = createQuotedTarget(ctx, contextInfo, quotedMessage, quotedDescriptor);

    const ownVisual = isVisual(ownDescriptor) ? ownTarget : null;
    const quotedVisual = isVisual(quotedDescriptor) ? quotedTarget : null;
    const visualTarget = ownVisual || quotedVisual;
    const ownAudio = ownDescriptor?.kind === "audio" ? ownTarget : null;
    const quotedAudio = quotedDescriptor?.kind === "audio" ? quotedTarget : null;
    const audioTarget = ownAudio || quotedAudio;

    if (visualTarget?.descriptor.viewOnce || audioTarget?.descriptor.viewOnce) {
      await ctx.reply("🔒 View-once media cannot be converted into an Audio Sticker. Send a normal photo, video, sticker, or audio file instead.");
      return;
    }

    // In photo mode, the second command is a reply to the audio that should be
    // attached to the sticker saved in this sender's temporary session.
    if (!visualTarget && audioTarget && session) {
      if (session.processing) {
        await ctx.reply("⏳ Your Audio Sticker is already being processed. Please wait for it to finish.");
        return;
      }
      session.processing = true;
      await safeReact(ctx, "⏳");
      try {
        const audioBuffer = await downloadTarget(ctx, audioTarget);
        await sendAudioSticker({
          sock: ctx.sock,
          chatJid: ctx.jid,
          stickerBuffer: session.stickerBuffer,
          animated: session.isAnimated,
          audioBuffer,
          audioExtension: audioExtension(audioTarget.descriptor),
          fallbackSeconds: audioTarget.descriptor.seconds,
          logger: ctx.logger
        });
        clearSession(key);
        await safeReact(ctx, "✅");
      } catch (error) {
        session.processing = false;
        await safeReact(ctx, "❌");
        await ctx.reply("❌ Failed to combine audio with the sticker: " +
          String(error?.message || error).slice(0, 160));
      }
      return;
    }

    if (!visualTarget) {
      if (audioTarget) {
        await ctx.reply(
          "⚠️ *NO PHOTO / STICKER SELECTED*\n\n" +
          "Reply to a *photo or sticker* with *.audsticker* first. " +
          "Then reply to an *MP3 / voice note* with *.audsticker* within 60 seconds."
        );
        return;
      }

      if (session) {
        await ctx.reply(activeSessionMessage(session));
        return;
      }

      await ctx.reply(
        "🔊 *AUDIO STICKER GENERATOR*\n" +
        "> _Create an animated sticker that plays the video's sound when tapped._\n\n" +
        "*VIDEO MODE*\n" +
        "Reply to a video (maximum *25 seconds*) with *.audsticker*. " +
        "The video becomes an animated sound sticker automatically.\n\n" +
        "*PHOTO / STICKER MODE*\n" +
        "1. Reply to a photo or sticker with *.audsticker*.\n" +
        "2. Reply to an MP3 / voice note with *.audsticker* within 60 seconds.\n\n" +
        "*CUSTOM PACK*\n" +
        "Use *.audsticker PackName|Author* when replying to the media.\n\n" +
        "Type *.audsticker cancel* to cancel an active session."
      );
      return;
    }

    if (visualTarget.descriptor.seconds > AUDIO_STICKER_MAX_SECONDS &&
        visualTarget.descriptor.kind === "video") {
      await safeReact(ctx, "❌");
      await ctx.reply("⚠️ Maximum video duration is *" + AUDIO_STICKER_MAX_SECONDS + " seconds* for Audio Stickers.");
      return;
    }

    await safeReact(ctx, "⏳");
    try {
      const { packName, author } = parsePack(raw);
      const visualBuffer = await downloadTarget(ctx, visualTarget);
      const stickerBuffer = await createStickerBuffer(
        visualBuffer,
        visualTarget.descriptor.kind,
        packName,
        author
      );
      const animated = visualTarget.descriptor.kind === "video" ||
        (visualTarget.descriptor.kind === "sticker" && isAnimatedWebp(stickerBuffer));

      // A supplied audio reply takes precedence. Otherwise a video contributes
      // its own soundtrack; photos and stickers open a short attachment session.
      if (audioTarget || visualTarget.descriptor.kind === "video") {
        const audioBuffer = audioTarget
          ? await downloadTarget(ctx, audioTarget)
          : visualBuffer;
        const audioInfo = audioTarget?.descriptor || visualTarget.descriptor;
        await sendAudioSticker({
          sock: ctx.sock,
          chatJid: ctx.jid,
          stickerBuffer,
          animated,
          audioBuffer,
          audioExtension: audioTarget ? audioExtension(audioInfo) : "mp4",
          fallbackSeconds: audioInfo.seconds,
          logger: ctx.logger
        });
        clearSession(key);
        await safeReact(ctx, "✅");
        return;
      }

      clearSession(key);
      const timer = setTimeout(() => {
        if (!sessions.has(key)) return;
        sessions.delete(key);
        ctx.sock.sendMessage(ctx.jid, {
          text: "⏰ *AUDIO STICKER SESSION EXPIRED*\n" +
            "> _The 60-second waiting period has expired. Send the photo/sticker again to create another Audio Sticker._"
        }).catch(() => {});
      }, SESSION_SECONDS * 1000);
      if (typeof timer.unref === "function") timer.unref();
      sessions.set(key, {
        stickerBuffer,
        isAnimated: animated,
        packName,
        author,
        expiresAt: Date.now() + SESSION_SECONDS * 1000,
        processing: false,
        timer
      });
      await safeReact(ctx, "✅");
      await ctx.reply(
        "✦ *AUDIO STICKER SESSION ACTIVATED* ✦\n" +
        "> _Your sticker media has been saved in a temporary session._\n\n" +
        "*SESSION DETAILS*\n" +
        "◦ *Pack:* " + packName + "\n" +
        "◦ *Author:* " + author + "\n" +
        "◦ *Type:* " + (animated ? "Animated sticker" : "Static image") + "\n" +
        "◦ *Maximum audio:* " + AUDIO_STICKER_MAX_SECONDS + " seconds\n" +
        "◦ *Session timeout:* " + SESSION_SECONDS + " seconds\n\n" +
        "*NEXT STEP*\n" +
        "Reply to an *MP3 / voice note* with *.audsticker*.\n" +
        "Type *.audsticker cancel* to cancel."
      );
    } catch (error) {
      await safeReact(ctx, "❌");
      await ctx.reply("❌ Failed to process media: " + String(error?.message || error).slice(0, 160));
    }
  }
};
