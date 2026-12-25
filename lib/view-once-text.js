/**
 * View-once text payload and destination parsing, ported from ONE-TAG.
 * Destination rules:
 * - In a group, the current group is the default target.
 * - In a private chat, a leading group number selects that joined group.
 * - A final phone number or JID overrides the current-chat destination.
 */
export function parseViewOnceTextArgs(value, currentJid) {
  let text = String(value ?? "").trim();
  let targetJid = String(currentJid ?? "").trim();

  const targetToken = text.match(/\s+([^\s]+)$/u);
  if (targetToken) {
    const possibleTarget = targetToken[1];
    if (/^[0-9]{8,15}$/.test(possibleTarget)) {
      targetJid = possibleTarget + "@s.whatsapp.net";
      text = text.slice(0, targetToken.index).trim();
    } else if (possibleTarget.includes("@")) {
      targetJid = normalizeTargetJid(possibleTarget);
      text = text.slice(0, targetToken.index).trim();
    }
  }

  return { text, targetJid };
}

function normalizeTargetJid(value) {
  const raw = String(value || "").trim();
  if (!raw.includes("@")) return "";
  const [local, ...domain] = raw.split("@");
  return local.split(":")[0] + "@" + domain.join("@").toLowerCase();
}

export function resolveViewOnceTextRoute(value, currentJid) {
  const raw = String(value ?? "").trim();
  const current = normalizeTargetJid(currentJid);
  if (!raw) return { text: "", targetJid: current, groupIndex: null };

  // Group-number selection is available from a private chat only.
  if (current && !current.endsWith("@g.us")) {
    const numbered = raw.match(/^(?:#)?([0-9]{1,3})\s+([\s\S]+)$/u);
    if (numbered) {
      return {
        text: numbered[2].trim(),
        targetJid: "",
        groupIndex: Number(numbered[1])
      };
    }

    // Also accept an explicit joined-group JID as the first token.
    const leadingJid = raw.match(/^([^\s]+@g\.us)\s+([\s\S]+)$/iu);
    if (leadingJid) {
      return {
        text: leadingJid[2].trim(),
        targetJid: normalizeTargetJid(leadingJid[1]),
        groupIndex: null
      };
    }
  }

  const parsed = parseViewOnceTextArgs(raw, current);
  return { ...parsed, groupIndex: null };
}

export function buildViewOnceTextPayload(text) {
  return {
    extendedTextMessage: {
      endCardTiles: [],
      text: String(text ?? ""),
      contextInfo: {
        mentionedJid: [],
        groupMentions: [],
        statusAttributions: []
      },
      viewOnce: true
    }
  };
}
