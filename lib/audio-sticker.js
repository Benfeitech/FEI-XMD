import { randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  downloadMediaMessage,
  prepareWAMessageMedia,
  proto
} from "@whiskeysockets/baileys";

const execFileAsync = promisify(execFile);
export const AUDIO_STICKER_MAX_SECONDS = 25;
const MAX_AUDIO_SECONDS = AUDIO_STICKER_MAX_SECONDS;
const MAX_ANIMATED_STICKER_BYTES = 500 * 1024;
const MAX_INPUT_BYTES = 16 * 1024 * 1024;
const ANIMATED_STICKER_SECONDS = 10;

function hasOwn(value, key) {
  return Boolean(value && Object.prototype.hasOwnProperty.call(value, key));
}

/**
 * Baileys 7.0.0-rc14 does not define WhatsApp's sound-sticker protobuf fields.
 * Current WhatsApp clients carry them as Message field 134 -> Message field 1
 * -> StickerMessage field 26 (AudioMessage).
 *
 * Patch only the generated encoder methods. The normal sticker and message
 * encoders remain responsible for every field they already understand.
 */
export function installAudioStickerProtoPatch(waProto = proto) {
  const Message = waProto?.Message;
  const StickerMessage = Message?.StickerMessage;
  if (!Message || !StickerMessage || Message.__feiAudioStickerPatched) return Boolean(Message?.__feiAudioStickerPatched);
  if (typeof Message.encode !== "function" ||
      typeof StickerMessage.encode !== "function" ||
      !Message.FutureProofMessage ||
      !Message.AudioMessage) {
    throw new Error("The installed Baileys protobuf does not expose the sound-sticker encoder types.");
  }

  const stickerEncode = StickerMessage.encode;
  StickerMessage.encode = function encodeStickerWithAudio(message, writer) {
    const audio = message && message.audioMessage;
    const shouldAppend = audio && hasOwn(message, "audioMessage");
    if (!shouldAppend) return stickerEncode.call(this, message, writer);

    delete message.audioMessage;
    try {
      const output = stickerEncode.call(this, message, writer);
      const targetWriter = writer || output;
      Message.AudioMessage.encode(audio, targetWriter.uint32(210).fork()).ldelim();
      return output;
    } finally {
      message.audioMessage = audio;
    }
  };

  if (typeof StickerMessage.fromObject === "function") {
    const stickerFromObject = StickerMessage.fromObject;
    StickerMessage.fromObject = function fromObjectWithAudio(value) {
      const result = stickerFromObject.call(this, value);
      if (value && value.audioMessage) {
        result.audioMessage = Message.AudioMessage.fromObject
          ? Message.AudioMessage.fromObject(value.audioMessage)
          : value.audioMessage;
      }
      return result;
    };
  }

  const messageEncode = Message.encode;
  Message.encode = function encodeAudioSticker(message, writer) {
    const audioSticker = message && message.audioStickerMessage;
    if (!audioSticker) return messageEncode.call(this, message, writer);

    const hadOwnSticker = hasOwn(message, "stickerMessage");
    const savedSticker = hadOwnSticker ? message.stickerMessage : undefined;
    const hadAudioSticker = hasOwn(message, "audioStickerMessage");

    if (hadOwnSticker) delete message.stickerMessage;
    if (hadAudioSticker) delete message.audioStickerMessage;

    try {
      const output = messageEncode.call(this, message, writer);
      const targetWriter = writer || output;
      Message.FutureProofMessage.encode(audioSticker, targetWriter.uint32(1074).fork()).ldelim();
      return output;
    } finally {
      if (hadOwnSticker) message.stickerMessage = savedSticker;
      if (hadAudioSticker) message.audioStickerMessage = audioSticker;
    }
  };

  if (typeof Message.fromObject === "function") {
    const messageFromObject = Message.fromObject;
    Message.fromObject = function fromObjectWithAudioSticker(value) {
      const result = messageFromObject.call(this, value);
      if (value && value.audioStickerMessage) {
        const wrapped = value.audioStickerMessage;
        const inner = wrapped.message || wrapped;
        result.audioStickerMessage = { message: inner };
      }
      return result;
    };
  }

  Object.defineProperty(Message, "__feiAudioStickerPatched", {
    value: true,
    configurable: false,
    enumerable: false,
    writable: false
  });
  return true;
}

export function isAnimatedWebp(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22 ||
      buffer.toString("ascii", 0, 4) !== "RIFF" ||
      buffer.toString("ascii", 8, 12) !== "WEBP") return false;

  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const type = buffer.toString("ascii", offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    if (type === "ANIM" || type === "ANMF") return true;
    if (type === "VP8X" && size >= 10 && (buffer[offset + 8] & 0x02) !== 0) return true;
    const next = offset + 8 + size + (size % 2);
    if (next <= offset || next > buffer.length) break;
    offset = next;
  }
  return false;
}

function makeExifData(packName, author) {
  const metadata = {
    "sticker-pack-id": "com.benfeitech.feixmd.audiosticker",
    "sticker-pack-name": String(packName || ""),
    "sticker-pack-publisher": String(author || ""),
    emojis: ["🔊"]
  };
  const header = Buffer.from([
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
    0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x16, 0x00, 0x00, 0x00
  ]);
  const json = Buffer.from(JSON.stringify(metadata), "utf8");
  const exif = Buffer.concat([header, json]);
  exif.writeUIntLE(json.length, 14, 4);
  return exif;
}

function addWebpExif(webp, exif) {
  if (!Buffer.isBuffer(webp) || webp.length < 16 ||
      webp.toString("ascii", 0, 4) !== "RIFF" ||
      webp.toString("ascii", 8, 12) !== "WEBP") {
    throw new Error("FFmpeg did not produce a valid WebP sticker.");
  }

  const chunks = [];
  let offset = 12;
  let hasVp8x = false;
  let animated = false;

  while (offset + 8 <= webp.length) {
    const type = webp.toString("ascii", offset, offset + 4);
    const size = webp.readUInt32LE(offset + 4);
    const end = offset + 8 + size + (size % 2);
    if (end > webp.length || end <= offset) {
      throw new Error("The generated WebP contains an invalid chunk.");
    }
    const chunk = Buffer.from(webp.subarray(offset, end));
    if (type === "VP8X") {
      hasVp8x = true;
      if (size >= 10) {
        chunk[8] |= 0x08; // EXIF metadata is present.
        if (animated) chunk[8] |= 0x02;
      }
    }
    if (type === "ANIM" || type === "ANMF") animated = true;
    if (type !== "EXIF") chunks.push(chunk);
    offset = end;
  }

  if (!hasVp8x) {
    const extendedHeader = Buffer.alloc(18);
    extendedHeader.write("VP8X", 0, 4, "ascii");
    extendedHeader.writeUInt32LE(10, 4);
    extendedHeader[8] = 0x18 | (animated ? 0x02 : 0);
    extendedHeader.writeUIntLE(511, 12, 3);
    extendedHeader.writeUIntLE(511, 15, 3);
    chunks.unshift(extendedHeader);
  } else {
    // ANIM/ANMF chunks can appear after VP8X, so update its animation flag
    // after the complete chunk list has been inspected.
    const vp8x = chunks.find(chunk => chunk.toString("ascii", 0, 4) === "VP8X");
    if (vp8x && vp8x.length >= 18 && animated) vp8x[8] |= 0x02;
  }

  const padding = exif.length % 2 ? Buffer.from([0]) : Buffer.alloc(0);
  const exifHeader = Buffer.alloc(8);
  exifHeader.write("EXIF", 0, 4, "ascii");
  exifHeader.writeUInt32LE(exif.length, 4);
  const body = Buffer.concat([...chunks, exifHeader, exif, padding]);
  const header = Buffer.alloc(12);
  header.write("RIFF", 0, 4, "ascii");
  header.writeUInt32LE(body.length + 4, 4);
  header.write("WEBP", 8, 4, "ascii");
  return Buffer.concat([header, body]);
}

async function runFfmpeg(args, timeout = 60_000) {
  try {
    return await execFileAsync("ffmpeg", ["-hide_banner", ...args], {
      windowsHide: true,
      timeout,
      maxBuffer: 1024 * 1024
    });
  } catch (error) {
    if (error?.code === "ENOENT") {
      throw new Error("FFmpeg is not installed on this runtime. Install FFmpeg and restart FEI XMD.");
    }
    if (error?.killed || error?.code === "ETIMEDOUT") {
      throw new Error("Media processing took too long. Try a shorter video or smaller file.");
    }
    throw error;
  }
}

async function withTempDirectory(prefix, callback) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  try {
    return await callback(directory);
  } finally {
    await fs.rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}

async function createAnimatedSticker(inputPath, outputPath) {
  const attempts = [
    [10, 85], [10, 75], [10, 70], [10, 60], [8, 50], [8, 40]
  ];
  let best = null;

  for (const [fps, quality] of attempts) {
    await runFfmpeg([
      "-y", "-i", inputPath,
      "-t", String(ANIMATED_STICKER_SECONDS),
      "-vf",
      "fps=" + fps + ",scale=512:512:force_original_aspect_ratio=increase,crop=512:512,format=rgba,setsar=1",
      "-an",
      "-c:v", "libwebp_anim",
      "-lossless", "0",
      "-compression_level", "6",
      "-quality", String(quality),
      "-loop", "0",
      "-preset", "picture",
      "-fps_mode", "passthrough",
      outputPath
    ]);

    const candidate = await fs.readFile(outputPath);
    if (!isAnimatedWebp(candidate)) {
      throw new Error("The video did not produce an animated sticker. Try a different short video.");
    }
    best = candidate;
    if (candidate.length <= MAX_ANIMATED_STICKER_BYTES) break;
  }

  if (!best) throw new Error("FFmpeg did not create an animated sticker.");
  if (best.length > MAX_ANIMATED_STICKER_BYTES) {
    throw new Error("This video is still too large after compression. Try a shorter or smaller video.");
  }
  return best;
}

async function createImageSticker(inputPath, outputPath) {
  await runFfmpeg([
    "-y", "-i", inputPath,
    "-vf", "scale=512:512:force_original_aspect_ratio=increase,crop=512:512,format=rgba,setsar=1",
    "-frames:v", "1",
    "-an",
    "-c:v", "libwebp",
    "-lossless", "0",
    "-quality", "85",
    "-compression_level", "6",
    outputPath
  ]);

  const sticker = await fs.readFile(outputPath);
  if (!sticker.length || sticker.length > MAX_ANIMATED_STICKER_BYTES) {
    throw new Error("The image is too large to use as a sound sticker. Try a smaller image.");
  }
  return sticker;
}

export async function createStickerBuffer(buffer, kind, packName, author) {
  const inputBuffer = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
  if (!inputBuffer.length) throw new Error("The downloaded media is empty.");
  if (inputBuffer.length > MAX_INPUT_BYTES) throw new Error("This file is too large. Send media under 16 MB.");

  let webp;
  if (kind === "video") {
    webp = await withTempDirectory("fei-audsticker-video-", async directory => {
      const inputPath = path.join(directory, "source.mp4");
      const outputPath = path.join(directory, "sticker.webp");
      await fs.writeFile(inputPath, inputBuffer);
      return createAnimatedSticker(inputPath, outputPath);
    });
  } else if (kind === "image") {
    webp = await withTempDirectory("fei-audsticker-image-", async directory => {
      const inputPath = path.join(directory, "source.jpg");
      const outputPath = path.join(directory, "sticker.webp");
      await fs.writeFile(inputPath, inputBuffer);
      return createImageSticker(inputPath, outputPath);
    });
  } else if (kind === "sticker") {
    webp = inputBuffer;
    if (webp.toString("ascii", 0, 4) !== "RIFF" || webp.toString("ascii", 8, 12) !== "WEBP") {
      throw new Error("The selected sticker is not a valid WebP file.");
    }
  } else {
    throw new Error("Reply to a short video, photo, or WebP sticker.");
  }

  const result = addWebpExif(webp, makeExifData(packName, author));
  if (result.length > MAX_ANIMATED_STICKER_BYTES) {
    throw new Error("The generated sticker exceeds WhatsApp's 500 KB animated-sticker size limit. Use a shorter or smaller video.");
  }
  return result;
}

function parseDuration(stderr) {
  const matches = [...String(stderr || "").matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)];
  if (!matches.length) return 0;
  const last = matches[matches.length - 1];
  const seconds = Number(last[1]) * 3600 + Number(last[2]) * 60 + Number(last[3]);
  return Number.isFinite(seconds) ? seconds : 0;
}

function safeAudioExtension(extension) {
  const value = String(extension || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  return ["ogg", "opus", "mp3", "m4a", "mp4", "aac", "wav", "webm", "3gp"].includes(value)
    ? value
    : "mp3";
}

async function audioToOgg(buffer, extension, fallbackSeconds = 0) {
  const inputBuffer = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
  if (!inputBuffer.length) throw new Error("The audio download is empty.");
  if (inputBuffer.length > MAX_INPUT_BYTES) throw new Error("The audio file is too large. Keep it under 16 MB.");

  return withTempDirectory("fei-audsticker-audio-", async directory => {
    const inputPath = path.join(directory, "source." + safeAudioExtension(extension));
    const outputPath = path.join(directory, "audio.ogg");
    await fs.writeFile(inputPath, inputBuffer);

    let stderr = "";
    try {
      const result = await runFfmpeg([
        "-y", "-i", inputPath,
        "-vn", "-map", "0:a:0",
        "-t", String(MAX_AUDIO_SECONDS),
        "-af", "aresample=48000:async=1:first_pts=0",
        "-c:a", "libopus",
        "-b:a", "48k",
        "-vbr", "on",
        "-compression_level", "10",
        "-ac", "1",
        "-ar", "48000",
        "-application", "audio",
        "-avoid_negative_ts", "make_zero",
        "-f", "ogg",
        outputPath
      ], 90_000);
      stderr = result.stderr;
    } catch (error) {
      if (/matches no streams|does not contain any stream|no audio/i.test(String(error?.stderr || error?.message || ""))) {
        throw new Error("The selected video has no audio track. Use a video that contains sound.");
      }
      throw error;
    }

    const ogg = await fs.readFile(outputPath);
    if (ogg.length < 200) throw new Error("The audio output is empty or too short.");
    const convertedSeconds = parseDuration(stderr);
    const fallback = Number(fallbackSeconds);
    const seconds = Math.max(1, Math.min(
      MAX_AUDIO_SECONDS,
      Math.round(convertedSeconds || (Number.isFinite(fallback) && fallback > 0 ? fallback : 5))
    ));
    return { ogg, seconds };
  });
}

export async function downloadAudioStickerMedia(sock, wrapped, logger) {
  if (!wrapped?.key?.remoteJid || !wrapped?.key?.id || !wrapped?.message) {
    throw new Error("The selected WhatsApp media message is incomplete.");
  }
  const reuploadRequest = typeof sock?.updateMediaMessage === "function"
    ? message => sock.updateMediaMessage(message)
    : undefined;
  return downloadMediaMessage(wrapped, "buffer", {}, {
    logger,
    ...(reuploadRequest ? { reuploadRequest } : {})
  });
}

export async function sendAudioSticker({
  sock,
  chatJid,
  stickerBuffer,
  animated,
  audioBuffer,
  audioExtension,
  fallbackSeconds = 0,
  logger
}) {
  installAudioStickerProtoPatch();

  if (typeof sock?.waUploadToServer !== "function" || typeof sock?.relayMessage !== "function") {
    throw new Error("The connected Baileys socket does not expose the media upload and relay methods required for sound stickers.");
  }

  const { ogg, seconds } = await audioToOgg(audioBuffer, audioExtension, fallbackSeconds);
  const upload = sock.waUploadToServer;
  const [preparedSticker, preparedAudio] = await Promise.all([
    prepareWAMessageMedia(
      { sticker: stickerBuffer, isAnimated: Boolean(animated) },
      { upload, logger }
    ),
    prepareWAMessageMedia(
      { audio: ogg, mimetype: "audio/ogg; codecs=opus", ptt: false, seconds },
      { upload, logger }
    )
  ]);

  if (!preparedSticker?.stickerMessage || !preparedAudio?.audioMessage) {
    throw new Error("Baileys could not prepare the sticker or audio payload.");
  }

  preparedSticker.stickerMessage.isAnimated = Boolean(animated);
  preparedSticker.stickerMessage.audioMessage = preparedAudio.audioMessage;

  // The top-level fields inherited from preparedSticker are intentionally not
  // own properties. The patched Message encoder wraps them inside field 134.
  const payload = Object.assign(Object.create(preparedSticker), {
    audioStickerMessage: { message: preparedSticker },
    messageContextInfo: { messageSecret: randomBytes(32) }
  });

  await sock.relayMessage(chatJid, payload, {});
  return { seconds, stickerBytes: stickerBuffer.length, audioBytes: ogg.length };
}
