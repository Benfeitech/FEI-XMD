import path from "node:path";
import { EventEmitter } from "node:events";
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestWaWebVersion,
  useMultiFileAuthState
} from "@whiskeysockets/baileys";
import pino from "pino";

import { resolveCommandInput } from "../handlers/command-loader.js";
import { getMessageSender, messageText, numberFromJid } from "./message-utils.js";
import { isOwnerNumber } from "./owner-utils.js";
import { buildMenu } from "./menu.js";
import { getGroupGreetingSettings } from "./group-greetings.js";
import { handleGroupLinkMessage } from "./group-moderation.js";
import { getStatusAutomationSettings, processIncomingStatus } from "./status-automation.js";
import { createAntiDeleteRuntime } from "./anti-delete.js";
import { createSessionPreferences } from "./session-preferences.js";
import { createGroupHistory } from "./group-history.js";
import { WordChainGame } from "./wcg-game.js";
import { createWordChainEchoGuard } from "./wcg-echo.js";
import { recordPresenceUpdate } from "./presence-tracker.js";

const MAX_PROCESSED_IDS = 2000;
const VERSION_LOOKUP_TIMEOUT_MS = 8000;
const QR_READY_TIMEOUT_MS = 25000;

function isPaired(creds) {
  return Boolean(creds && (creds.registered || creds.account));
}

function statusCodeFrom(error) {
  return Number(error?.output?.statusCode || error?.data?.statusCode || error?.statusCode || 0);
}

function createDeferred() {
  let resolve;
  const promise = new Promise(done => {
    resolve = done;
  });
  return { promise, resolve };
}

export function createWhatsAppRuntime({
  config,
  theme,
  commands = [],
  lookup = new Map(),
  sessionDirectory: requestedSessionDirectory,
  sessionId = "primary",
  socketFactory = makeWASocket
} = {}) {
  if (!config) throw new TypeError("Bot configuration is required.");

  const events = new EventEmitter();
  const sessionDirectory = path.resolve(String(
    requestedSessionDirectory || config.sessionDirectory || "./auth_info_baileys"
  ));
  const logger = pino({ level: config.logLevel || process.env.LOG_LEVEL || "info" });
  const processedIds = new Set();
  const antiDelete = createAntiDeleteRuntime();
  const features = createSessionPreferences({
    sessionDirectory,
    defaultPrefix: config.prefix || ".",
    defaultMode: config.defaultMode || "public"
  });
  const groupHistory = createGroupHistory({
    dataDirectory: config.dataDirectory || path.join(path.dirname(sessionDirectory), "data"),
    sessionId
  });
  let activePrefix = String(config.prefix || ".");
  let activeMode = String(config.defaultMode || "public");
  const wordChainGame = new WordChainGame({ prefix: () => activePrefix });
  const wordChainEchoGuard = createWordChainEchoGuard();
  const cachedPolls = new Map();
  const messageTextCache = new Map();
  let wordChainTicker = null;

  let authState = null;
  let saveCreds = null;
  let socket = null;
  let status = "idle";
  let connected = false;
  let stopped = false;
  let startPromise = null;
  let reconnectTimer = null;
  let reconnectAttempts = 0;
  let lastError = "";
  let qrSeen = false;
  const qrReady = createDeferred();
  let messageQueue = Promise.resolve();

  function getStatus() {
    const self = socket?.user?.id || socket?.user?.lid || authState?.creds?.me?.id || "";
    return {
      id: String(sessionId),
      status,
      paired: isPaired(authState?.creds),
      connected,
      phoneNumber: numberFromJid(self),
      reconnectAttempts,
      lastError
    };
  }

  function rememberProcessed(id) {
    if (!id) return false;
    if (processedIds.has(id)) return true;
    processedIds.add(id);
    if (processedIds.size > MAX_PROCESSED_IDS) {
      const oldest = processedIds.values().next().value;
      processedIds.delete(oldest);
    }
    return false;
  }

  function scheduleReconnect(error) {
    if (stopped || reconnectTimer) return;
    lastError = String(error?.message || error || "Connection closed");
    connected = false;
    status = "reconnecting";
    const delayMs = Math.min(30000, 1000 * (2 ** Math.min(reconnectAttempts, 5)));
    reconnectAttempts += 1;
    events.emit("reconnecting", { delayMs, attempts: reconnectAttempts, error: lastError });
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void connect().catch(connectError => {
        lastError = String(connectError?.message || connectError);
        events.emit("runtimeError", connectError);
        scheduleReconnect(connectError);
      });
    }, delayMs);
  }

  function cachePollMessage(msg) {
    const jid = String(msg?.key?.remoteJid || "");
    const id = String(msg?.key?.id || "");
    if (!jid || !id || !msg?.message) return;
    const body = unwrapMessage(msg.message);
    const poll = body.pollCreationMessage || body.pollCreationMessageV2 ||
      body.pollCreationMessageV3;
    if (poll) {
      cachedPolls.set(jid + ":" + id, { msg, updates: [] });
      while (cachedPolls.size > 500) cachedPolls.delete(cachedPolls.keys().next().value);
    }
    const update = body.pollUpdateMessage;
    const pollId = String(update?.pollCreationMessageKey?.id || "");
    if (pollId) {
      const record = cachedPolls.get(jid + ":" + pollId);
      if (record) record.updates.push(msg);
    }
  }

  async function sendWordChainMessages(messages, skipChat = "", activeSocket = socket) {
    if (!Array.isArray(messages) || !activeSocket) return;
    for (const item of messages) {
      if (!item?.chat || item.chat === skipChat) continue;
      try {
        await activeSocket.sendMessage(item.chat, {
          text: String(item.text || ""),
          mentions: Array.isArray(item.mentions) ? item.mentions : []
        });
        if (/WORD CHAIN STARTED/i.test(String(item.text || ""))) {
          wordChainGame.markStartAnnounced(item.chat, Date.now());
        }
      } catch (error) {
        logger.warn({ err: error, chat: item.chat }, "Word Chain message delivery failed");
      }
    }
  }

  function startWordChainTicker(activeSocket) {
    if (wordChainTicker) clearInterval(wordChainTicker);
    wordChainTicker = setInterval(() => {
      if (!connected || socket !== activeSocket || stopped) return;
      void sendWordChainMessages(wordChainGame.tick(Date.now()), "", activeSocket);
    }, 1000);
    wordChainTicker.unref?.();
  }

  async function processChatAutomation(msg, activeSocket, jid, text) {
    if (msg?.key?.fromMe) return;
    const [settings, globalSettings] = await Promise.all([
      features.getChatSettings(jid),
      features.getChatSettings("global")
    ]);
    const senderJid = getMessageSender(msg, activeSocket);
    if (settings.autotype) {
      await activeSocket.sendPresenceUpdate("composing", jid).catch(() => {});
      const timer = setTimeout(() => activeSocket.sendPresenceUpdate("paused", jid).catch(() => {}), 1100);
      timer.unref?.();
    }
    if (settings.autorec) {
      await activeSocket.sendPresenceUpdate("recording", jid).catch(() => {});
      const timer = setTimeout(() => activeSocket.sendPresenceUpdate("paused", jid).catch(() => {}), 1300);
      timer.unref?.();
    }
    if (settings.autoreact) {
      const keys = Array.isArray(settings.reactkeys) ? settings.reactkeys : [];
      const normalizedText = String(text || "").toLowerCase();
      if (!keys.length || keys.some(word => normalizedText.includes(String(word).toLowerCase()))) {
        const emoji = String(settings.reactmode || "✴️").trim().slice(0, 16) || "✴️";
        await activeSocket.sendMessage(jid, { react: { text: emoji, key: msg.key } }).catch(() => {});
      }
    }
    if (globalSettings.alwayson) {
      await activeSocket.sendPresenceUpdate("available").catch(() => {});
    }
    return senderJid;
  }

  async function dispatchMessage(msg, activeSocket) {
    if (!msg?.message || !msg?.key?.remoteJid) return;
    const jid = String(msg.key.remoteJid);
    if (jid === "status@broadcast") {
      try {
        const settings = await getStatusAutomationSettings();
        await processIncomingStatus({ sock: activeSocket, msg, settings });
      } catch (error) {
        logger.warn({ err: error }, "Incoming status automation failed");
      }
      return;
    }
    if (jid === "newsletter") return;
    const messageId = String(msg.key.id || "");
    if (messageId && rememberProcessed(jid + ":" + messageId)) return;

    await antiDelete.cacheIncomingMessage(activeSocket, msg);

    const text = messageText(msg.message);
    const senderForCache = getMessageSender(msg, activeSocket);
    if (msg.key?.id) {
      const cacheKey = jid + ":" + String(msg.key.id);
      messageTextCache.set(cacheKey, {
        jid, senderJid: senderForCache,
        senderName: String(msg.pushName || "Unknown"),
        text: String(text || "")
      });
      while (messageTextCache.size > 2000) {
        messageTextCache.delete(messageTextCache.keys().next().value);
      }
    }
    const [storedPrefix, storedMode] = await Promise.all([
      features.getPrefix(),
      features.getMode()
    ]);
    activePrefix = storedPrefix;
    activeMode = storedMode;
    const prefix = activePrefix;
    cachePollMessage(msg);
    if (jid.endsWith("@g.us")) {
      const sender = getMessageSender(msg, activeSocket);
      void groupHistory.record(msg, {
        senderJid: sender,
        senderName: msg.pushName,
        text,
        isBotCommand: Boolean(prefix && text.startsWith(prefix))
      }).catch(error => logger.warn({ err: error }, "Group history record failed"));
    }
    await processChatAutomation(msg, activeSocket, jid, text).catch(error =>
      logger.warn({ err: error }, "Chat automation failed")
    );
    const moderateLinks = async () => {
      try {
        await handleGroupLinkMessage({ sock: activeSocket, msg, text, config });
      } catch (error) {
        logger.warn({ err: error, group: jid }, "Group link moderation failed");
      }
    };

    if (!text || !prefix || !text.startsWith(prefix)) {
      await moderateLinks();
      if (!wordChainEchoGuard.shouldIgnore(msg, text)) {
        const gameMessages = await wordChainGame.handle(
          jid, getMessageSender(msg, activeSocket), text, msg.pushName, Date.now()
        );
        await sendWordChainMessages(gameMessages, "", activeSocket);
      }
      return;
    }

    const parsed = resolveCommandInput(text.slice(prefix.length).trim(), lookup);
    if (!parsed) {
      await moderateLinks();
      return;
    }

    const senderJid = getMessageSender(msg, activeSocket);
    const owner = isOwnerNumber(config, senderJid);
    if (activeMode === "private" && !owner) return;
    if (!owner) {
      const aliases = await features.getCommandBanAliases(activeSocket, senderJid);
      const banned = (await Promise.all(aliases.map(alias => features.isCommandBanned(alias)))).some(Boolean);
      if (banned) return;
    }
    const sessionConfig = { ...config, prefix: activePrefix };
    const context = {
      sock: activeSocket,
      msg,
      jid,
      senderJid,
      text: text.slice(prefix.length).trim(),
      commandName: parsed.commandName,
      args: parsed.args,
      config: sessionConfig,
      theme,
      sessionId,
      commands,
      connectionOpen: connected,
      mode: activeMode,
      command: parsed.commandName,
      owner,
      features,
      groupHistory,
      wordChainGame,
      logger,
      setPrefix: async value => {
        activePrefix = await features.setPrefix(value);
        return activePrefix;
      },
      setMode: async value => {
        activeMode = await features.setMode(value);
        return activeMode;
      },
      getCachedPoll: (chatJid, id) => cachedPolls.get(String(chatJid || "") + ":" + String(id || "")) || null,
      sendWordChainMessages: (messages, skipChat = "") => sendWordChainMessages(messages, skipChat, activeSocket),
      buildMenu: () => buildMenu({ commands, config: sessionConfig, theme }),
      send: (content, options = {}) => activeSocket.sendMessage(
        jid, content,
        options === false ? {} : options === true ? { quoted: msg } :
          (options && typeof options === "object" ? options : {})
      ),
      sendPlain: async (value, quoted = true) => {
        const payload = typeof value === "string" ? { text: value } : value;
        return activeSocket.sendMessage(jid, payload, quoted ? { quoted: msg } : {});
      },
      react: async emoji => activeSocket.sendMessage(jid, {
        react: { text: String(emoji || "✅").slice(0, 16), key: msg.key }
      }),
      reply: async (content, options = {}) => {
        const payload = typeof content === "string" ? { text: content } : content;
        if (!payload || typeof payload !== "object") {
          throw new TypeError("A reply must be text or a WhatsApp message payload.");
        }
        const replyOptions = options === false ? { quoted: false } : options;
        const { quoted, ...sendOptions } = replyOptions;
        return activeSocket.sendMessage(jid, payload, {
          ...sendOptions,
          ...(quoted === false ? {} : { quoted: quoted || msg })
        });
      }
    };

    try {
      await parsed.definition.run(context);
    } catch (error) {
      logger.error({ err: error, command: parsed.commandName, chat: jid }, "Command execution failed");
      events.emit("runtimeError", error);
      await context.reply("The command could not be completed. Please try again.").catch(() => {});
    }
  }

  function queueMessages(upsert, activeSocket) {
    if (!upsert || upsert.type !== "notify" || !Array.isArray(upsert.messages)) return;
    messageQueue = messageQueue.then(async () => {
      for (const msg of upsert.messages) {
        if (stopped || socket !== activeSocket) break;
        await dispatchMessage(msg, activeSocket);
      }
    }).catch(error => {
      logger.error({ err: error }, "Incoming message queue failed");
      events.emit("runtimeError", error);
    });
  }

  async function connect() {
    if (stopped) return null;
    if (!authState || !saveCreds) throw new Error("Baileys authentication state has not been initialized.");

    status = "connecting";
    let version;
    try {
      const versionInfo = await fetchLatestWaWebVersion({
        signal: AbortSignal.timeout(VERSION_LOOKUP_TIMEOUT_MS)
      });
      if (Array.isArray(versionInfo?.version)) version = versionInfo.version;
      if (versionInfo?.isLatest === false) {
        logger.warn({ error: versionInfo.error?.message }, "Using the Baileys bundled WhatsApp Web version");
      }
    } catch (error) {
      logger.warn({ err: error }, "WhatsApp Web version lookup failed; using the Baileys default version");
    }

    if (stopped) return null;

    const nextSocket = socketFactory({
      ...(version ? { version } : {}),
      auth: authState,
      logger,
      browser: Browsers.windows(String(config.browser || "Chrome")),
      printQRInTerminal: false,
      markOnlineOnConnect: false,
      syncFullHistory: false,
      connectTimeoutMs: 30000,
      keepAliveIntervalMs: 25000,
      defaultQueryTimeoutMs: 60000
    });

    socket = nextSocket;
    nextSocket.ev.on("creds.update", saveCreds);
    nextSocket.ev.on("messages.upsert", update => queueMessages(update, nextSocket));
    nextSocket.ev.on("messages.update", updates => {
      void (async () => {
        if (!Array.isArray(updates)) return;
        for (const update of updates) {
          await antiDelete.handleDeleteUpdate(nextSocket, update);
          const key = update?.key;
          if (!key?.remoteJid || !key?.id) continue;
          const record = messageTextCache.get(String(key.remoteJid) + ":" + String(key.id));
          const pollUpdates = Array.isArray(update.update?.pollUpdates) ? update.update.pollUpdates : [];
          const cachedPoll = cachedPolls.get(String(key.remoteJid) + ":" + String(key.id));
          if (cachedPoll && pollUpdates.length) cachedPoll.updates.push(...pollUpdates);
          const editedEnvelope = update.update?.message?.editedMessage;
          const editedContent = editedEnvelope && (editedEnvelope.message || editedEnvelope);
          if (!record || !editedContent) continue;
          const updatedText = messageText(editedContent);
          if (updatedText === record.text) continue;
          const settings = await features.getChatSettings(record.jid);
          if (settings.antiedit) {
            const number = numberFromJid(record.senderJid);
            await nextSocket.sendMessage(record.jid, {
              text: "✏️ *MESSAGE EDITED*\\n" +
                "Sender: " + record.senderName + (number ? " (@" + number + ")" : "") + "\\n" +
                "Previous: " + (record.text || "[message]").slice(0, 1200) + "\\n" +
                "Updated: " + (updatedText || "[message text removed]").slice(0, 1200),
              mentions: record.senderJid?.includes("@") ? [record.senderJid] : []
            }).catch(error => logger.warn({ err: error }, "Anti-edit alert delivery failed"));
          }
          record.text = updatedText;
        }
      })().catch(error => {
        logger.warn({ err: error }, "Anti-delete update handling failed");
      });
    });
    nextSocket.ev.on("presence.update", update => {
      recordPresenceUpdate(update, Date.now(), sessionId);
    });
    nextSocket.ev.on("call", payload => {
      void (async () => {
        const settings = await features.getChatSettings("global");
        if (!settings.anticall) return;
        const calls = Array.isArray(payload) ? payload : [payload];
        for (const call of calls) {
          if (!call?.from || (call.status && call.status !== "offer")) continue;
          if (typeof nextSocket.rejectCall === "function" && call.id) {
            await nextSocket.rejectCall(call.id, call.from).catch(() => {});
          }
          await nextSocket.sendMessage(call.from, {
            text: "📵 FEI XMD cannot accept calls on this account."
          }).catch(() => {});
        }
      })().catch(error => logger.warn({ err: error }, "Anti-call handler failed"));
    });
    nextSocket.ev.on("group-participants.update", update => {
      void (async () => {
        if (!update?.id || !Array.isArray(update.participants)) return;
        if (update.action !== "add" && update.action !== "remove") return;
        const settings = await getGroupGreetingSettings(update.id);
        const type = update.action === "add" ? "welcome" : "goodbye";
        const greeting = settings[type];
        if (!greeting?.enabled || !greeting.message) return;

        let groupName = "this group";
        try {
          const metadata = await nextSocket.groupMetadata(update.id);
          groupName = String(metadata?.subject || groupName);
        } catch {}

        for (const participant of update.participants) {
          const candidateIds = [
            participant?.pn,
            participant?.phoneNumber,
            participant?.id,
            participant?.jid,
            participant?.lid,
            participant
          ].map(value => String(value || "").trim()).filter(value => value.includes("@"));
          const participantId = candidateIds.find(value => value.endsWith("@s.whatsapp.net")) ||
            candidateIds[0] || "";
          if (!participantId) continue;

          const numberSource = String(
            participant?.phoneNumber || participant?.pn || participantId
          );
          const number = numberSource.split("@")[0].split(":")[0].replace(/\D/g, "");
          const user = number ? "@" + number : "a group member";
          const text = String(greeting.message)
            .replace(/\{user\}/g, user)
            .replace(/\{number\}/g, number || "unknown")
            .replace(/\{group\}/g, groupName.slice(0, 100))
            .slice(0, 900);

          try {
            await nextSocket.sendMessage(update.id, {
              text,
              mentions: number ? [participantId] : []
            });
          } catch (error) {
            logger.warn({ err: error, group: update.id }, "Could not send group greeting");
          }
        }
      })().catch(error => {
        logger.warn({ err: error }, "Group greeting event failed");
      });
    });

    nextSocket.ev.on("connection.update", update => {
      if (socket !== nextSocket || stopped) return;

      if (update.qr) {
        qrSeen = true;
        qrReady.resolve(update.qr);
        events.emit("qr", update.qr);
      }

      if (update.connection === "connecting") status = "connecting";

      if (update.connection === "open") {
        connected = true;
        status = "connected";
        void features.getChatSettings("global").then(settings => {
          if (settings.alwayson) return activeSocket.sendPresenceUpdate("available");
        }).catch(() => {});
        startWordChainTicker(activeSocket);
        reconnectAttempts = 0;
        lastError = "";
        events.emit("connected", getStatus());
      }

      if (update.connection === "close") {
        connected = false;
        const error = update.lastDisconnect?.error;
        const code = statusCodeFrom(error);
        lastError = String(error?.message || "WhatsApp connection closed");

        if (code === DisconnectReason.loggedOut) {
          status = "logged_out";
          events.emit("loggedOut", { status: getStatus(), error });
          return;
        }

        status = "reconnecting";
        scheduleReconnect(error || "WhatsApp connection closed");
      }
    });

    events.emit("socketCreated", { sessionId, socket: nextSocket });
    return nextSocket;
  }

  async function start() {
    if (startPromise) return startPromise;
    stopped = false;
    startPromise = (async () => {
      status = "starting";
      await Promise.all([features.load(), groupHistory.load()]);
      activePrefix = await features.getPrefix();
      activeMode = await features.getMode();
      const auth = await useMultiFileAuthState(sessionDirectory);
      authState = auth.state;
      saveCreds = auth.saveCreds;
      await connect();
      return getStatus();
    })().catch(error => {
      startPromise = null;
      status = "error";
      lastError = String(error?.message || error);
      throw error;
    });
    return startPromise;
  }

  async function requestPairingCode(phoneNumber) {
    const phone = String(phoneNumber || "").replace(/\D/g, "");
    if (!/^\d{8,15}$/.test(phone)) {
      throw new Error("Enter a valid WhatsApp number with country code (8–15 digits).");
    }
    if (!socket) throw new Error("The WhatsApp socket is not ready. Start the runtime first.");
    if (isPaired(authState?.creds)) throw new Error("This session is already paired.");

    if (!qrSeen) {
      let timeout;
      try {
        await Promise.race([
          qrReady.promise,
          new Promise((_, reject) => {
            timeout = setTimeout(() => reject(new Error(
              "WhatsApp did not prepare a pairing request in time. Check the connection and try again."
            )), QR_READY_TIMEOUT_MS);
          })
        ]);
      } finally {
        if (timeout) clearTimeout(timeout);
      }
    }

    if (!socket || stopped) throw new Error("The WhatsApp connection stopped before pairing.");
    const code = await socket.requestPairingCode(phone);
    return { code: String(code), phoneNumber: phone };
  }

  async function stop() {
    stopped = true;
    connected = false;
    status = "stopped";
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = null;

    antiDelete.clear();
    if (wordChainTicker) clearInterval(wordChainTicker);
    wordChainTicker = null;
    await Promise.all([
      groupHistory.flush().catch(error => logger.warn({ err: error }, "Group history flush failed")),
      features.flush().catch(error => logger.warn({ err: error }, "Session preferences flush failed"))
    ]);
    const activeSocket = socket;
    socket = null;
    if (activeSocket) {
      try {
        activeSocket.end(new Error("FEI XMD runtime stopped"));
      } catch (error) {
        logger.debug({ err: error }, "Socket shutdown completed with a warning");
      }
    }
    await messageQueue.catch(() => {});
    events.emit("stopped", getStatus());
  }

  return {
    start,
    stop,
    getStatus,
    requestPairingCode,
    on: (event, listener) => {
      events.on(event, listener);
      return () => events.off(event, listener);
    },
    get socket() {
      return socket;
    },
    get sessionDirectory() {
      return sessionDirectory;
    }
  };
}
