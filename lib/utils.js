export function isPaired(creds) {
  return Boolean(creds && (creds.registered || creds.account));
}

export function isHalfPaired(creds) {
  return !isPaired(creds) && Boolean(creds && creds.me);
}

export function normalizeJid(jid) {
  if (!jid || typeof jid !== "string" || !jid.includes("@")) return "";
  const parts = jid.split("@");
  return parts[0].split(":")[0] + "@" + parts.slice(1).join("@");
}

export function getSelfJids(sock) {
  return [sock.user && sock.user.id, sock.user && sock.user.lid]
    .map(normalizeJid).filter(Boolean);
}

export function getSelfJid(sock) {
  return getSelfJids(sock)[0] || null;
}

export function getSenderJid(msg, sock) {
  if (msg.key && msg.key.fromMe) return getSelfJid(sock);
  if (msg.key && msg.key.participant) return normalizeJid(msg.key.participant);
  return normalizeJid(msg.key && msg.key.remoteJid);
}

export function isOwnerMessage(msg, senderJid, sock, config) {
  if (msg.key && msg.key.fromMe) return true;
  const normalized = normalizeJid(senderJid);
  if (normalized && getSelfJids(sock).includes(normalized)) return true;

  if (config.ownerNumber && normalized) {
    const digits = normalized.split("@")[0].replace(/\D/g, "");
    if (digits === config.ownerNumber) return true;
  }
  return false;
}

export function unwrapMessage(message) {
  let current = message;
  for (let i = 0; i < 6 && current; i++) {
    if (current.ephemeralMessage && current.ephemeralMessage.message) {
      current = current.ephemeralMessage.message;
    } else if (current.viewOnceMessage && current.viewOnceMessage.message) {
      current = current.viewOnceMessage.message;
    } else if (current.viewOnceMessageV2 && current.viewOnceMessageV2.message) {
      current = current.viewOnceMessageV2.message;
    } else if (current.viewOnceMessageV2Extension && current.viewOnceMessageV2Extension.message) {
      current = current.viewOnceMessageV2Extension.message;
    } else if (current.documentWithCaptionMessage && current.documentWithCaptionMessage.message) {
      current = current.documentWithCaptionMessage.message;
    } else if (current.deviceSentMessage && current.deviceSentMessage.message) {
      current = current.deviceSentMessage.message;
    } else {
      break;
    }
  }
  return current || {};
}

export function extractText(message) {
  const value = unwrapMessage(message);
  return String(
    value.conversation ||
    (value.extendedTextMessage && value.extendedTextMessage.text) ||
    (value.imageMessage && value.imageMessage.caption) ||
    (value.videoMessage && value.videoMessage.caption) ||
    (value.documentMessage && value.documentMessage.caption) ||
    (value.buttonsResponseMessage && value.buttonsResponseMessage.selectedButtonId) ||
    (value.templateButtonReplyMessage && value.templateButtonReplyMessage.selectedId) ||
    (value.listResponseMessage && value.listResponseMessage.singleSelectReply &&
      value.listResponseMessage.singleSelectReply.selectedRowId) ||
    ""
  ).trim();
}

export function getContextInfo(message) {
  const value = unwrapMessage(message);
  return (
    (value.extendedTextMessage && value.extendedTextMessage.contextInfo) ||
    (value.imageMessage && value.imageMessage.contextInfo) ||
    (value.videoMessage && value.videoMessage.contextInfo) ||
    (value.documentMessage && value.documentMessage.contextInfo) ||
    (value.buttonsResponseMessage && value.buttonsResponseMessage.contextInfo) ||
    (value.listResponseMessage && value.listResponseMessage.contextInfo) || null
  );
}

export function getQuotedMessage(msg) {
  const info = getContextInfo(msg.message);
  return (info && info.quotedMessage) || null;
}

export function getQuotedKey(msg, sock) {
  const info = getContextInfo(msg.message);
  if (!info || !info.stanzaId || !msg.key || !msg.key.remoteJid) return null;
  const participant = normalizeJid(info.participant || "");
  const fromMe = Boolean(participant && getSelfJids(sock).includes(participant));
  const key = { remoteJid: msg.key.remoteJid, id: info.stanzaId, fromMe };
  if (participant) key.participant = participant;
  return key;
}

export function getMentionedJids(msg) {
  const info = getContextInfo(msg.message);
  return Array.from(new Set(((info && info.mentionedJid) || []).map(normalizeJid).filter(Boolean)));
}

export function getTargets(msg, args) {
  const mentioned = getMentionedJids(msg);
  if (mentioned.length) return mentioned;
  const info = getContextInfo(msg.message);
  if (info && info.participant) return [normalizeJid(info.participant)].filter(Boolean);
  const numbers = String(args || "").match(/\+?\d{8,15}/g) || [];
  return Array.from(new Set(numbers.map(number => number.replace(/\D/g, "") + "@s.whatsapp.net")));
}

export function numberFromJid(jid) {
  return String(jid || "").split("@")[0].split(":")[0].replace(/\D/g, "");
}

export function formatDuration(totalSeconds) {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remaining = seconds % 60;
  const parts = [];
  if (days) parts.push(days + "d");
  if (hours || days) parts.push(hours + "h");
  if (minutes || hours || days) parts.push(minutes + "m");
  parts.push(remaining + "s");
  return parts.join(" ");
}

export function getMessageAgeMs(msg) {
  let raw = msg.messageTimestamp;
  if (raw && typeof raw.toNumber === "function") raw = raw.toNumber();
  else if (raw && typeof raw === "object" && typeof raw.low === "number") raw = raw.low;
  const timestamp = Number(raw);
  if (!Number.isFinite(timestamp) || timestamp <= 0) return null;
  const timestampMs = timestamp < 1000000000000 ? timestamp * 1000 : timestamp;
  return Math.max(0, Date.now() - timestampMs);
}

export function participantJid(participant) {
  return normalizeJid((participant && (participant.id || participant.jid)) || "");
}

export function participantIsAdmin(participant) {
  return Boolean(participant && (participant.admin === "admin" || participant.admin === "superadmin"));
}

export function isJidAdmin(jid, participants) {
  const normalized = normalizeJid(jid);
  return (participants || []).some(participant =>
    participantJid(participant) === normalized && participantIsAdmin(participant)
  );
}

/* A small expression parser; it never evaluates user input as JavaScript. */
export function calculateExpression(input) {
  const source = String(input || "").replace(/\s+/g, "");
  if (!source || source.length > 100) {
    throw new Error("Enter an expression, e.g. .calc (10 + 5) * 2");
  }

  const tokens = source.match(/(?:\d+(?:\.\d*)?|\.\d+)|[()+\-*/%^]/g) || [];
  if (tokens.join("") !== source) {
    throw new Error("Only numbers, brackets, +, -, *, /, %, and ^ are allowed.");
  }

  let index = 0;
  const peek = () => tokens[index];
  const take = () => tokens[index++];

  function primary() {
    const token = take();
    if (token === "(") {
      const value = expression();
      if (take() !== ")") throw new Error("Missing closing bracket.");
      return value;
    }
    if (token === undefined || (!/^\d/.test(token) && !/^\.\d/.test(token))) {
      throw new Error("Invalid expression.");
    }
    return Number(token);
  }

  function power() {
    const left = primary();
    if (peek() === "^") {
      take();
      return left ** unary();
    }
    return left;
  }

  function unary() {
    if (peek() === "+") {
      take();
      return unary();
    }
    if (peek() === "-") {
      take();
      return -unary();
    }
    return power();
  }

  function term() {
    let value = unary();
    while (["*", "/", "%"].includes(peek())) {
      const operator = take();
      const right = unary();
      if ((operator === "/" || operator === "%") && right === 0) {
        throw new Error("Cannot divide by zero.");
      }
      if (operator === "*") value *= right;
      if (operator === "/") value /= right;
      if (operator === "%") value %= right;
    }
    return value;
  }

  function expression() {
    let value = term();
    while (peek() === "+" || peek() === "-") {
      const operator = take();
      const right = term();
      value = operator === "+" ? value + right : value - right;
    }
    return value;
  }

  const result = expression();
  if (index !== tokens.length) throw new Error("Invalid expression.");
  if (!Number.isFinite(result)) throw new Error("The result is outside the supported range.");
  return Number(result.toPrecision(12)).toString();
}
