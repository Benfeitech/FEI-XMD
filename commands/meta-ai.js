import { normalizeJid } from "../lib/command-helpers.js";
import { POWERED_FOOTER } from "../lib/api-client.js";

const META_AI_JID = "867051314767696@bot";

function isMetaAiParticipant(participant) {
  return normalizeJid(
    participant?.id || participant?.jid || participant?.lid ||
    participant?.phoneNumber || participant?.pn || ""
  ) === META_AI_JID;
}

async function sendMetaNotice(ctx, text) {
  await ctx.send({ text: text + "\n\n" + POWERED_FOOTER }, false, true);
}

async function updateMetaAi(ctx, action) {
  if (!String(ctx.jid || "").endsWith("@g.us")) {
    await ctx.reply("Use this command inside a WhatsApp group.");
    return;
  }

  try {
    // Metadata is a helpful duplicate check, not a permission gate. If the
    // lookup fails, still attempt the same participant update as the reference script.
    let alreadyPresent = false;
    try {
      const metadata = await ctx.sock.groupMetadata(ctx.jid);
      const participants = Array.isArray(metadata?.participants) ? metadata.participants : [];
      alreadyPresent = participants.some(isMetaAiParticipant);
    } catch {}

    if (action === "add" && alreadyPresent) {
      await sendMetaNotice(ctx, "ℹ️ Meta AI is already in this group.");
      return;
    }
    if (action === "remove" && !alreadyPresent) {
      // Only short-circuit when metadata was actually retrieved. We distinguish
      // an empty participant list from an unavailable metadata lookup.
      const metadataCheck = await ctx.sock.groupMetadata(ctx.jid).catch(() => null);
      if (metadataCheck) {
        await sendMetaNotice(ctx, "ℹ️ Meta AI is not in this group.");
        return;
      }
    }

    // Match the working reference script: Baileys can resolve with per-JID
    // status codes in an array. Treat a resolved call as completed and only
    // report a failure when the participant-update promise actually throws.
    await ctx.sock.groupParticipantsUpdate(ctx.jid, [META_AI_JID], action);

    await sendMetaNotice(ctx, action === "add"
      ? "✅ Meta AI added to this group successfully."
      : "✅ Meta AI removed from this group successfully.");
  } catch (error) {
    await ctx.reply("❌ Failed to " + action + " Meta AI: " +
      String(error?.message || error).slice(0, 250));
  }
}

export default [
  {
    name: "addmeta",
    aliases: ["addai", "addmetaai"],
    category: "Group",
    description: "Add Meta AI to this WhatsApp group without a local admin check.",
    run: ctx => updateMetaAi(ctx, "add")
  },
  {
    name: "removemeta",
    aliases: ["removeai", "removemetaai"],
    category: "Group",
    description: "Remove Meta AI from this WhatsApp group without a local admin check.",
    run: ctx => updateMetaAi(ctx, "remove")
  }
];
