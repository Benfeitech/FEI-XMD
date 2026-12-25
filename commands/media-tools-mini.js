import {
  requestNabeesJson,
  requestExternalJson,
  unicodeBox,
  withPoweredFooter,
  validateHttpUrl
} from "../lib/api-client.js";
import { getContextInfo, getMentionedJids, normalizeJid } from "../lib/utils.js";
import { Buffer } from "node:buffer";

function normalizeImage(value) {
  if (Buffer.isBuffer(value)) return value;
  if (typeof value !== "string") throw new Error("The image service returned an invalid image.");
  if (/^data:image\/(?:png|jpe?g|webp);base64,/i.test(value)) {
    return Buffer.from(value.slice(value.indexOf(",") + 1), "base64");
  }
  return { url: validateHttpUrl(value, "image") };
}

async function sendImage(ctx, value, caption) {
  const image = normalizeImage(value);
  await ctx.send({
    image,
    caption: withPoweredFooter(caption, 900)
  }, false);
}

function getTargetForPp(ctx) {
  const info = getContextInfo(ctx.msg.message);
  const mentioned = getMentionedJids(ctx.msg);
  if (mentioned.length) return mentioned[0];

  const quotedParticipant = normalizeJid((info && info.participant) || "");
  if (quotedParticipant) return quotedParticipant;

  if (info && info.quotedMessage && !ctx.jid.endsWith("@g.us")) {
    return normalizeJid(ctx.jid);
  }
  return normalizeJid(ctx.senderJid || "");
}

export default [
{
    name: "ssweb",
    category: "Media & Tools",
    description: "Take a screenshot of a public website.",
    run: async ctx => {
      const parts = String(ctx.args || "").trim().split(/\s+/).filter(Boolean);
      if (!parts.length) throw new Error("Usage: " + ctx.config.prefix + "ssweb https://example.com [desktop_fhd|mobile]");
      const url = validateHttpUrl(parts[0], "website");
      const requestedDevice = String(parts[1] || "desktop_fhd").toLowerCase();
      const device = requestedDevice === "desktop" ? "desktop_fhd" : requestedDevice;
      if (!["desktop_fhd", "mobile"].includes(device)) {
        throw new Error("Device must be desktop_fhd or mobile.");
      }
      await ctx.reply(unicodeBox("🌐 ᴡᴇʙsɪᴛᴇ sᴄʀᴇᴇɴsʜᴏᴛ",
        "Website URL: " + url + "\nDevice profile: " + device + "\n\nCapturing the website screenshot...", { footer: false }));
      const payload = await requestNabeesJson("tools/webscreenshot", { url, device }, 90000);
      if (payload?.success !== true) {
        throw new Error(String(payload?.message || "The screenshot service could not capture that website."));
      }
      const imageUrl = validateHttpUrl(payload?.imageUrl, "screenshot image");
      await sendImage(ctx, imageUrl, "🌐 *WEBSITE SCREENSHOT*\n🔗 _URL:_ \`" + url + "\`\n📱 _Device:_ *" + device.toUpperCase() + "*");
    }
  },
{
    name: "bible",
    category: "Media & Tools",
    description: "Look up a Bible verse or passage by reference.",
    run: async ctx => {
      const reference = String(ctx.args || "").trim();
      if (!reference) throw new Error("Usage: " + ctx.config.prefix + "bible John 3:16");
      if (reference.length > 180) throw new Error("Keep the Bible reference under 180 characters.");

      await ctx.reply(unicodeBox("📖 ʙɪʙʟᴇ sᴇᴀʀᴄʜ",
        "Reference: *" + reference + "*\n\nSubmitting the passage lookup request to the Bible text service...", { footer: false }));
      const payload = await requestExternalJson("https://eliteprotech-apis.zone.id/search/bible", { q: reference });
      const text = String(payload && payload.text || "").trim();
      if (!text) throw new Error("No Bible passage was returned for that reference.");
      const header = [
        "*" + String(payload.title || "THE HOLY BIBLE") + "*",
        "📍 _Reference:_ *" + String(payload.reference || reference) + "*",
        payload.version ? "📚 _Version:_ `" + String(payload.version) + "`" : ""
      ].filter(Boolean).join("\n");
      await ctx.reply(unicodeBox("📖 ʙɪʙʟᴇ sᴇᴀʀᴄʜ", header + "\n\n*PASSAGE*\n" + text, { footer: true }), false);
    }
  },
{
    name: "pp",
    category: "Media & Tools",
    description: "Show your profile picture or the picture of a replied-to user.",
    run: async ctx => {
      const target = getTargetForPp(ctx);
      if (!target) throw new Error("Reply to a user's message or mention that user.");
      let imageUrl;
      try {
        imageUrl = await ctx.sock.profilePictureUrl(target, "image");
      } catch {
        throw new Error("That user has no profile picture available to this account.");
      }
      if (!imageUrl || !/^https:\/\//i.test(imageUrl)) {
        throw new Error("That user's profile picture is unavailable.");
      }
      await ctx.send({
        image: { url: imageUrl },
        caption: withPoweredFooter("👤 *PROFILE PICTURE*\n_Account:_ @" + target.split("@")[0].split(":")[0], 900)
      }, false);
    }
  },


].filter(command => ["ssweb","bible","pp"].includes(command.name));