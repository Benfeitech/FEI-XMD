import {
  generateWAMessageFromContent,
  proto
} from "@whiskeysockets/baileys";
import { normalizeJid } from "../lib/utils.js";
import {
  buildViewOnceTextPayload,
  resolveViewOnceTextRoute
} from "../lib/view-once-text.js";

const GROUPS_PER_PAGE = 20;
const MAX_VIEW_ONCE_TEXT_LENGTH = 4000;

function safeGroupSubject(value) {
  return String(value || "Unnamed group")
    .replace(/[\r\n\t]+/g, " ")
    .trim()
    .slice(0, 80) || "Unnamed group";
}

export async function fetchJoinedGroups(sock) {
  if (typeof sock?.groupFetchAllParticipating !== "function") {
    throw new Error("This WhatsApp connection cannot list joined groups. Reconnect FEI XMD and try again.");
  }
  const result = await sock.groupFetchAllParticipating();
  return Object.entries(result || {})
    .map(([key, value]) => ({
      id: normalizeJid(String(value?.id || key || "")),
      subject: safeGroupSubject(value?.subject)
    }))
    .filter(group => group.id.endsWith("@g.us"))
    .sort((a, b) => a.subject.localeCompare(b.subject) || a.id.localeCompare(b.id));
}

async function ownerOnly(ctx, commandName) {
  if (ctx.owner) return true;
  await ctx.reply("⛔ Only the connected FEI XMD owner can use " + commandName + ".");
  return false;
}

async function listGroups(ctx) {
  if (!(await ownerOnly(ctx, ".groups"))) return;
  if (String(ctx.jid || "").endsWith("@g.us")) {
    await ctx.reply("Use .groups in a private chat with FEI XMD so the list of your joined groups stays private.");
    return;
  }
  let groups;
  try {
    groups = await fetchJoinedGroups(ctx.sock);
  } catch (error) {
    await ctx.reply("⚠️ Could not fetch your joined groups: " +
      String(error?.message || error).replace(/[\r\n]+/g, " ").slice(0, 220));
    return;
  }

  if (!groups.length) {
    await ctx.reply("No WhatsApp groups were found for this connected account.");
    return;
  }

  const pageToken = String(ctx.args || "").trim();
  const pageNumber = pageToken ? Number(pageToken) : 1;
  if (!Number.isInteger(pageNumber) || pageNumber < 1) {
    await ctx.reply("Usage: " + ctx.config.prefix + "groups [page number]");
    return;
  }

  const pageCount = Math.max(1, Math.ceil(groups.length / GROUPS_PER_PAGE));
  if (pageNumber > pageCount) {
    await ctx.reply("There are " + groups.length + " joined groups across " + pageCount +
      " page(s). Use " + ctx.config.prefix + "groups " + pageCount + " for the last page.");
    return;
  }

  const start = (pageNumber - 1) * GROUPS_PER_PAGE;
  const rows = groups.slice(start, start + GROUPS_PER_PAGE).map((group, offset) =>
    (start + offset + 1) + ". *" + group.subject + "*\n   " + group.id
  );

  await ctx.reply([
    "📋 *YOUR JOINED WHATSAPP GROUPS*",
    "Total groups: " + groups.length,
    "Page: " + pageNumber + "/" + pageCount,
    "",
    rows.join("\n\n"),
    "",
    "Send view-once text to a group: " + ctx.config.prefix + "vvt <group number> <text>",
    "Next page: " + ctx.config.prefix + "groups " + Math.min(pageNumber + 1, pageCount)
  ].join("\n"));
}

async function sendViewOnceText(ctx, route) {
  const targetJid = normalizeJid(route.targetJid);
  if (!targetJid || (!targetJid.endsWith("@g.us") && !targetJid.endsWith("@s.whatsapp.net"))) {
    throw new Error("The destination must be a joined group or a WhatsApp phone-number JID.");
  }

  const userJid = normalizeJid(String(ctx.sock?.user?.id || ctx.sock?.user?.lid || ""));
  if (!userJid) {
    throw new Error("Could not determine the connected WhatsApp account JID.");
  }
  if (typeof ctx.sock?.relayMessage !== "function") {
    throw new Error("This WhatsApp connection cannot relay view-once text messages.");
  }

  const payload = proto.Message.fromObject(buildViewOnceTextPayload(route.text));
  const generated = generateWAMessageFromContent(targetJid, payload, { userJid });
  if (!generated?.message || !generated?.key?.id) {
    throw new Error("Baileys could not prepare the view-once text message.");
  }
  await ctx.sock.relayMessage(targetJid, generated.message, {
    messageId: generated.key.id
  });
  return targetJid;
}

export default [
  {
    name: "groups",
    category: "Owner",
    ownerOnly: true,
    description: "List all WhatsApp groups joined by this connected account, with numbers for targeting.",
    run: listGroups
  },
  {
    name: "vvt",
    aliases: ["viewoncetext", "vvtext"],
    category: "Owner",
    ownerOnly: true,
    description: "Send view-once text to this chat, a joined group number, or a phone number.",
    run: async ctx => {
      if (!(await ownerOnly(ctx, ".vvt"))) return;

      const raw = String(ctx.args || "").trim();
      if (!raw) {
        await ctx.reply([
          "🔒 *VIEW-ONCE TEXT*",
          "Send to this group or DM: " + ctx.config.prefix + "vvt Your secret text",
          "From DM, target a group by its .groups number: " + ctx.config.prefix + "vvt 2 Your secret text",
          "Target a phone number: " + ctx.config.prefix + "vvt Your secret text 2348012345678",
          "Target a joined group JID: " + ctx.config.prefix + "vvt 120363000000000000@g.us Your secret text",
          "List joined groups: " + ctx.config.prefix + "groups"
        ].join("\n"));
        return;
      }
      if (raw.length > MAX_VIEW_ONCE_TEXT_LENGTH + 100) {
        await ctx.reply("Keep the view-once message under " + MAX_VIEW_ONCE_TEXT_LENGTH + " characters.");
        return;
      }

      const currentJid = normalizeJid(String(ctx.jid || ""));
      if (!currentJid) {
        await ctx.reply("⚠️ Could not determine the current chat.");
        return;
      }

      let route = resolveViewOnceTextRoute(raw, currentJid);
      if (!route.text) {
        await ctx.reply("Enter the text you want to send as view-once.");
        return;
      }
      if (route.text.length > MAX_VIEW_ONCE_TEXT_LENGTH) {
        await ctx.reply("Keep the view-once message under " + MAX_VIEW_ONCE_TEXT_LENGTH + " characters.");
        return;
      }

      let groups = null;
      const needsGroupLookup = route.groupIndex !== null ||
        (route.targetJid.endsWith("@g.us") && route.targetJid !== currentJid);
      if (needsGroupLookup) {
        try {
          groups = await fetchJoinedGroups(ctx.sock);
        } catch (error) {
          await ctx.reply("⚠️ Could not verify the target group: " +
            String(error?.message || error).replace(/[\r\n]+/g, " ").slice(0, 200));
          return;
        }
      }

      if (route.groupIndex !== null) {
        const index = route.groupIndex - 1;
        if (!groups || index < 0 || index >= groups.length) {
          await ctx.reply("That group number is not in your joined-groups list. Run " +
            ctx.config.prefix + "groups to check the current numbering.");
          return;
        }
        route = { ...route, targetJid: groups[index].id, targetName: groups[index].subject };
      } else if (route.targetJid.endsWith("@g.us") && route.targetJid !== currentJid) {
        const group = (groups || []).find(item => item.id === route.targetJid);
        if (!group) {
          await ctx.reply("That group is not joined by this FEI XMD account. Run " +
            ctx.config.prefix + "groups to see the groups it has joined.");
          return;
        }
        route.targetName = group.subject;
      }

      try {
        const targetJid = await sendViewOnceText(ctx, route);
        if (targetJid !== currentJid) {
          const label = route.targetName || (targetJid.endsWith("@g.us")
            ? "the selected group"
            : "+" + targetJid.split("@")[0]);
          await ctx.reply("✅ View-once text sent to " + label + ".");
        }
      } catch (error) {
        await ctx.reply("❌ I couldn't send that view-once text: " +
          String(error?.message || error).replace(/[\r\n]+/g, " ").slice(0, 220));
      }
    }
  }
];
