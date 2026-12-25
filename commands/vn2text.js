import { downloadMediaMessage } from "@whiskeysockets/baileys";
import { askAI, hasWhisperApiKey, transcribeAudioWithWhisper } from "../lib/group-ai.js";

async function transcribeWithFallback(buffer, options = {}) {
  try {
    return await transcribeAudioWithWhisper(buffer, options);
  } catch (primaryError) {
    const endpoint = String(process.env.FEI_WHISPER_FALLBACK_URL || "").trim();
    if (!endpoint) throw primaryError;

    let url;
    try {
      url = new URL(endpoint);
    } catch {
      throw new Error("FEI_WHISPER_FALLBACK_URL is not a valid URL.");
    }
    const isLocal = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
    if ((url.protocol !== "https:" && !(isLocal && url.protocol === "http:")) || url.username || url.password) {
      throw new Error("The fallback transcription URL must use HTTPS (HTTP is allowed only for localhost).");
    }

    const mimetype = String(options.mimetype || "audio/ogg; codecs=opus").split(";")[0].trim().toLowerCase();
    const extensionByType = {
      "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/mp3": "mp3",
      "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/wav": "wav",
      "audio/x-wav": "wav", "audio/webm": "webm", "video/mp4": "mp4"
    };
    const form = new FormData();
    form.append("file", new Blob([buffer], { type: mimetype || "audio/ogg" }),
      "voice-note." + (extensionByType[mimetype] || "ogg"));
    form.append("model", String(process.env.FEI_WHISPER_FALLBACK_MODEL || "whisper-1"));

    const headers = { accept: "application/json" };
    const apiKey = String(process.env.FEI_WHISPER_FALLBACK_KEY || "").trim();
    if (apiKey) headers.authorization = "Bearer " + apiKey;

    let response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers,
        body: form,
        signal: AbortSignal.timeout(Math.max(15000, Number(options.timeoutMs) || 90000))
      });
    } catch (error) {
      throw new Error("The fallback transcription service could not be reached: " +
        String(error && error.message || error).slice(0, 150));
    }

    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new Error("The fallback transcription service returned an unreadable response.");
    }
    if (!response.ok || payload?.error || payload?.success === false || payload?.status === false) {
      const detail = payload?.error?.message || payload?.error || payload?.message || "The request failed.";
      throw new Error("Fallback transcription failed: " + String(detail).slice(0, 180));
    }
    const transcript = String(payload?.text || payload?.transcript || payload?.data?.text || "").trim();
    if (!transcript) throw new Error("The fallback transcription service returned no transcript.");
    console.warn(".vn2text used the configured fallback transcription service after Whisper failed.");
    return transcript;
  }
}


function unwrap(message) {
  let current = message && typeof message === "object" ? message : {};
  for (let i = 0; i < 8; i += 1) {
    const next = current.ephemeralMessage?.message || current.viewOnceMessage?.message ||
      current.viewOnceMessageV2?.message || current.documentWithCaptionMessage?.message;
    if (!next) break;
    current = next;
  }
  return current || {};
}
function contextInfo(message) {
  let current = message;
  for (let i = 0; current && i < 8; i += 1) {
    for (const key of ["extendedTextMessage", "imageMessage", "videoMessage", "documentMessage"]) {
      if (current[key]?.contextInfo) return current[key].contextInfo;
    }
    current = current.ephemeralMessage?.message || current.viewOnceMessage?.message || current.viewOnceMessageV2?.message;
  }
  return null;
}
function splitText(value, max = 3000) {
  let rest = String(value || "").trim();
  const parts = [];
  while (rest.length > max) {
    let point = rest.lastIndexOf("\n", max);
    if (point < max * 0.55) point = rest.lastIndexOf(" ", max);
    if (point < max * 0.55) point = max;
    parts.push(rest.slice(0, point).trim());
    rest = rest.slice(point).trim();
  }
  if (rest) parts.push(rest);
  return parts.length ? parts : [""];
}
async function sendNoNewsletter(ctx, text) {
  return ctx.send({ text: String(text || "") }, false, false);
}
export default {
  name: "vn2text",
  category: "AI Media",
  description: "Transcribe a replied-to WhatsApp voice note and provide a short AI summary.",
  noReaction: true,
  run: async ctx => {
    try {
      const info = contextInfo(ctx.msg?.message);
      const quotedMessage = info?.quotedMessage;
      if (!info?.stanzaId || !quotedMessage) {
        return sendNoNewsletter(ctx, "🎙️ Reply directly to a voice note with " + ctx.config.prefix + "vn2text to transcribe it.");
      }
      const body = unwrap(quotedMessage);
      const audio = body.audioMessage;
      const mimetype = String(audio?.mimetype || "audio/ogg; codecs=opus");
      if (!audio || (!audio.ptt && !/audio\/ogg/i.test(mimetype))) {
        return sendNoNewsletter(ctx, "The replied-to message is not a WhatsApp voice note.");
      }
      if (!hasWhisperApiKey() && !String(process.env.FEI_WHISPER_FALLBACK_URL || "").trim()) {
        return sendNoNewsletter(ctx, "🔑 Voice transcription needs OPENAI_API_KEY or FEI_WHISPER_FALLBACK_URL in the bot environment.");
      }
      const wrapped = {
        key: {
          remoteJid: ctx.jid,
          id: String(info.stanzaId),
          fromMe: false,
          ...(info.participant ? { participant: info.participant } : {})
        },
        message: quotedMessage,
        messageTimestamp: ctx.msg.messageTimestamp
      };
      const buffer = await downloadMediaMessage(wrapped, "buffer", {}, {
        reuploadRequest: ctx.sock.updateMediaMessage
      });
      const transcript = String(await transcribeWithFallback(buffer, { mimetype, timeoutMs: 90000 }) || "").trim();
      if (!transcript) throw new Error("The transcription service returned no text.");
      let summary = "Summary unavailable; transcript recovered successfully.";
      try {
        summary = String(await askAI(
          "Summarize this voice-note transcript in one clear sentence. Do not add facts. Return only that sentence:\n\n" + transcript.slice(0, 3000),
          { maxTokens: 120 }
        ) || "").trim() || summary;
      } catch (error) {
        console.warn("vn2text summary fallback failed:", error && error.message || error);
      }
      const chunks = splitText(transcript);
      for (let i = 0; i < chunks.length; i += 1) {
        await sendNoNewsletter(ctx, "📝 *VOICE NOTE TRANSCRIPT*" + (chunks.length > 1 ? " (" + (i+1) + "/" + chunks.length + ")" : "") + "\n\n" + chunks[i]);
      }
      await sendNoNewsletter(ctx, "📌 *Summary:* " + summary.slice(0, 500));
    } catch (error) {
      console.warn(".vn2text failed:", error && error.message || error);
      await sendNoNewsletter(ctx, "❌ I couldn't transcribe that voice note.\n" + String(error && error.message || "Please try again later.").slice(0, 240));
    }
  }
};
