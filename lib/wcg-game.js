const JOIN_WINDOW_MS = 60_000;
const START_WORD_LENGTH = 4;
const MAX_WORD_LENGTH = 12;
const START_TURN_SECONDS = 30;
const MIN_TURN_SECONDS = 5;
const DM_GAME_KEY = "__fei_xmd_private_word_chain__";
const DICTIONARY_TIMEOUT_MS = 3500;

const BOT_WORDS = (
  "apple bridge candle dragon engine forest garden harbor island jungle kitten lemon monkey number orange " +
  "planet queen rocket silver tiger umbrella violin window yellow zebra anchor butter castle dinner eagle " +
  "flower guitar hammer insect jacket knight ladder market nature ocean pencil quiet rabbit shadow turtle " +
  "unique valley winter yogurt zipper animal basket circle doctor energy friend golden honest impact journey " +
  "kingdom lantern mirror network office pirate quality rainbow sunset teacher upgrade village whisper youth " +
  "adventure beautiful calendar delivery elephant favorite grateful hospital important knowledge language mountain " +
  "necessary operation paradise question remember sandwich together universe vacation wonderful xylophone zeppelin " +
  "eager earth echo edge ember envelope evening example explore expert family farmer feather festival field figure " +
  "finish flame flight fresh galaxy gentle giant ginger glory grammar gravity green ground growth habit handle happy " +
  "harvest health heart heaven helpful holiday honey hope horizon human humble hungry idea imagine improve income " +
  "indeed inside inspire instant iron ivory issue item jealous jewel journal judge justice keeper kernel kitchen " +
  "label labor laptop latest laugh leader learning legend letter liberty license lifetime lightning limit little " +
  "living local logic lonely lovely lucky lunar machine magic magnet major manage manner maple marble marine master " +
  "maximum meadow meaning measure memory message mighty million mineral minute miracle mission modern modest moment " +
  "motion museum music mystery narrow nation native natural nearby needle nephew never night noble normal notice novel " +
  "object observe obtain obvious offer online option orbit order origin output outside owner oxygen package palace " +
  "parent party passion patient pattern peace people perfect perform perhaps person picture pioneer plastic player " +
  "pleasant plenty pocket poetry policy portion powder power present pretty prevent primary prince prison private " +
  "problem process produce program project promise proper protect proud provide public purpose puzzle quarter quick " +
  "quiz racing random ranger rapid rarely rather reach reason rebuild recall receive record reduce reflect regular " +
  "relax release remain remind remote repair repeat report rescue resolve respect respond result retail return reveal " +
  "reward rhythm ribbon river robust rotate royal rubber runner safety sailor salary sample school science screen " +
  "search season secret section secure select senior series service settle shelter shining should signal simple " +
  "single sister skill sleep slight smooth soccer social softly solar solid solve source speech spirit split sport " +
  "spring square stable station steady stone store storm story stream street strong student study success sudden " +
  "summer supply support surface surprise system table talent target temple tender tennis theory thrive thunder " +
  "ticket timber timely tissue tomato topic total tower travel treat trench trend trial tribute tricky triple triumph " +
  "tropical trouble trusted truth tunnel twenty unable unity universal unusual update useful value vanish velvet " +
  "vendor venture version victory video village vintage violet visible vision visitor visual vitamin voice volume " +
  "voyage waiting wander warmth warrior wealth weather website welcome western whale wheel whistle whole wicked winner " +
  "wisdom witness wonder wooden working world writer writing yearly yesterday younger zealous zenith xenon xerox xylem"
).toLowerCase().split(/\s+/);

const LOCAL_WORDS = new Set(BOT_WORDS);
const WORD_LOOKUP_CACHE = new Map();

async function defaultDictionaryCheck(word) {
  if (LOCAL_WORDS.has(word)) return true;
  if (WORD_LOOKUP_CACHE.has(word)) return WORD_LOOKUP_CACHE.get(word);
  let result = null;
  try {
    const response = await fetch("https://api.dictionaryapi.dev/api/v2/entries/en/" + encodeURIComponent(word), {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(DICTIONARY_TIMEOUT_MS)
    });
    if (response.status === 200) result = true;
    else if (response.status === 404) result = false;
  } catch {
    result = null;
  }
  if (result !== null) {
    WORD_LOOKUP_CACHE.set(word, result);
    if (WORD_LOOKUP_CACHE.size > 1500) WORD_LOOKUP_CACHE.delete(WORD_LOOKUP_CACHE.keys().next().value);
  }
  return result;
}


function cleanName(value, fallback = "Player") {
  const text = String(value || fallback)
    .replace(/[\r\n*_~\x60]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text.slice(0, 50) || fallback;
}

function mentionText(jid, name) {
  if (jid && jid.includes("@")) return "@" + jid.split("@")[0].split(":")[0];
  return "*" + cleanName(name) + "*";
}

function mentionsFor(...jids) {
  return [...new Set(jids.filter(jid => jid && jid.includes("@")))];
}

function isGroupChat(chatId) {
  return String(chatId || "").endsWith("@g.us");
}

function playerLabel(player) {
  return mentionText(player.jid, player.name);
}

export function wordChainRules(prefix = ".") {
  return [
    "📜 *WORD CHAIN — RULES*",
    "• This is a multiplayer game. FEI XMD is the judge, not a player.",
    "• Type *join* within the 60-second lobby to participate.",
    "• At least *2 human players* must join before the game can begin.",
    "• If only one player has joined when the 60 seconds expire, the lobby keeps extending until another player joins; nobody is eliminated.",
    "• Start with a word of at least *4 English letters*; longer words are allowed.",
    "• Every accepted word raises the minimum length by 1, up to *12 letters*.",
    "• Every word after the first must start with the previous word's last letter.",
    "• You get *one answer per turn*. Short, repeated, unrecognised, multi-word, or wrong-letter answers eliminate you.",
    "• The first turn lasts 30 seconds. Time drops by 1 second after each accepted word, down to 5 seconds.",
    "• At 5 seconds remaining, the bot tags the player whose turn it is.",
    "• Eliminated players leave the turn order. The last player standing becomes champion.",
    "",
    "🎮 Start a lobby: " + prefix + "wcg or " + prefix + "wrg",
    "📜 Rules: " + prefix + "wcg rules",
    "🛑 Cancel: " + prefix + "wcg end",
    "",
    "In a group, type *join* in that group. In DMs, each player must message FEI XMD privately and type *join* while the private lobby is open."
  ].join("\n");
}

export class WordChainGame {
  constructor(options = {}) {
    this.prefix = typeof options.prefix === "function" ? options.prefix : () => options.prefix || ".";
    this.dictionaryCheck = options.dictionaryCheck || defaultDictionaryCheck;
    this.joinWindowMs = Number.isFinite(options.joinWindowMs) ? options.joinWindowMs : JOIN_WINDOW_MS;
    this.startWordLength = Number.isFinite(options.startWordLength) ? options.startWordLength : START_WORD_LENGTH;
    this.maxWordLength = Number.isFinite(options.maxWordLength) ? options.maxWordLength : MAX_WORD_LENGTH;
    this.startTurnSeconds = Number.isFinite(options.turnSeconds) ? options.turnSeconds : START_TURN_SECONDS;
    this.minTurnSeconds = Number.isFinite(options.minTurnSeconds) ? options.minTurnSeconds : MIN_TURN_SECONDS;
    this.games = new Map();
  }

  setPrefixProvider(provider) {
    if (typeof provider === "function") this.prefix = provider;
  }

  keyForChat(chatId) {
    return isGroupChat(chatId) ? chatId : DM_GAME_KEY;
  }

  hasGame(chatId) {
    return this.games.has(this.keyForChat(chatId));
  }

  // Restart the opening timer only after players have actually received the start notice.
  markStartAnnounced(chatId, now = Date.now()) {
    const game = this.games.get(this.keyForChat(chatId));
    if (!game || game.state !== "playing" || game.words.length > 0 || game.openingTurnActivated) return false;
    game.openingTurnActivated = true;
    game.turnDeadline = now + game.turnSeconds * 1000;
    game.turnReminderSent = false;
    return true;
  }

  makeMessage(chat, text, mentions = []) {
    return { chat, text, mentions: [...new Set(mentions.filter(Boolean))] };
  }

  recipientChats(game) {
    if (game.kind === "group") return [game.chatId];
    const chats = new Set([game.hostChatId]);
    for (const player of game.players) chats.add(player.chatId);
    return [...chats].filter(Boolean);
  }

  broadcast(game, text, mentions = []) {
    return this.recipientChats(game).map(chat => this.makeMessage(chat, text, mentions));
  }

  activePlayers(game) {
    return game.players.filter(player => player.active);
  }

  playerAt(game, index) {
    const length = game.players.length;
    if (!length) return null;
    for (let step = 0; step < length; step += 1) {
      const candidate = game.players[(index + step + length) % length];
      if (candidate && candidate.active) return candidate;
    }
    return null;
  }

  nextActiveIndex(game, fromIndex) {
    const length = game.players.length;
    for (let step = 1; step <= length; step += 1) {
      const index = (fromIndex + step) % length;
      if (game.players[index] && game.players[index].active) return index;
    }
    return -1;
  }

  turnSummary(game, heading = "") {
    const current = game.players[game.currentIndex];
    const nextIndex = this.nextActiveIndex(game, game.currentIndex);
    const next = nextIndex >= 0 ? game.players[nextIndex] : null;
    const lines = [];
    if (heading) lines.push(heading, "");
    lines.push(
      "🎯 *Current turn:* " + (current ? playerLabel(current) : "None"),
      "➡️ *Next in line:* " + (next ? playerLabel(next) : "No next player"),
      "📏 *Minimum word length:* " + game.requiredLength + "+ English letters",
      game.lastWord
        ? "🔗 *Must start with:* " + game.lastWord.slice(-1).toUpperCase()
        : "🔗 *First word:* any starting letter",
      "⏱ *Time left:* " + game.turnSeconds + " seconds",
      "🎯 *One answer only:* wrong answers mean elimination",
      "📝 *Valid words played:* " + game.words.length
    );
    return { text: lines.join("\n"), mentions: mentionsFor(current && current.jid, next && next.jid) };
  }

  start(chatId, userId, userName, now = Date.now()) {
    if (!chatId || !userId) {
      return { ok: false, text: "I couldn't identify this chat or player. Try again." };
    }

    const kind = isGroupChat(chatId) ? "group" : "dm";
    const key = kind === "group" ? chatId : DM_GAME_KEY;
    if (this.games.has(key)) {
      return {
        ok: false,
        text: "⚠️ A Word Chain lobby or game is already active " +
          (kind === "group" ? "in this group." : "for private-DM matchmaking.") +
          " Use " + this.prefix() + "wcg end to cancel it, or join the active lobby."
      };
    }

    const hostName = cleanName(userName, "Game Host");
    const game = {
      key,
      kind,
      chatId: kind === "group" ? chatId : null,
      hostChatId: chatId,
      hostId: userId,
      hostName,
      state: "lobby",
      players: [],
      openingTurnActivated: false,
      joinDeadline: now + this.joinWindowMs,
      reminded30: false,
      reminded15: false,
      startedAt: null,
      turnDeadline: null,
      turnReminderSent: false,
      requiredLength: this.startWordLength,
      turnSeconds: this.startTurnSeconds,
      currentIndex: 0,
      lastWord: "",
      used: new Set(),
      words: [],
      processing: false
    };
    this.games.set(key, game);

    const joinInstruction = kind === "dm"
      ? "DM the bot and type *join* to play."
      : "Type *join* in this group to play.";
    return {
      ok: true,
      mentions: [],
      text: [
        "🎮 *WORD CHAIN CHALLENGE*",
        "⚖️ FEI XMD judges each word • Players compete for the crown",
        "⏳ Lobby: 60s • Need at least 2 players",
        "👥 Players joined: *0*",
        "🗣️ " + joinInstruction,
        "📏 Start with at least *4 English letters*; longer words count.",
        "🔗 Each new word starts with the previous word's last letter.",
        "🎯 One answer per turn • Invalid answers mean elimination",
        "🛑 Cancel: " + this.prefix() + "wcg end"
      ].join("\n")
    };
  }

  join(chatId, userId, userName, now = Date.now()) {
    const key = this.keyForChat(chatId);
    const game = this.games.get(key);
    if (!game || game.state !== "lobby") {
      return { ok: false, text: "There is no open Word Chain lobby in this chat right now.", messages: [] };
    }
    if (game.kind === "group" && chatId !== game.chatId) {
      return { ok: false, text: "Join the lobby in the group where it was started.", messages: [] };
    }

    let lobbyUpdates = [];
    if (now >= game.joinDeadline) {
      lobbyUpdates = this.closeLobby(game, now);
      if (!this.games.has(key) || game.state !== "lobby") {
        return {
          ok: false,
          text: "The joining period has ended.",
          messages: lobbyUpdates
        };
      }
    }

    const existing = game.players.find(player => player.jid === userId);
    if (existing) {
      return {
        ok: true,
        text: "✅ You're already in! Players joined: " + game.players.length + ".",
        messages: lobbyUpdates
      };
    }

    const player = {
      jid: userId,
      name: cleanName(userName, "Player"),
      chatId: game.kind === "group" ? game.chatId : chatId,
      active: true,
      joinedAt: now
    };
    game.players.push(player);
    const text = "✅ " + playerLabel(player) + " joined the lobby • Players: *" + game.players.length +
      "* • " + Math.max(0, Math.ceil((game.joinDeadline - now) / 1000)) + "s left.";
    return {
      ok: true,
      text,
      messages: [...lobbyUpdates, ...this.broadcast(game, text, mentionsFor(player.jid))]
    };
  }

  closeLobby(game, now) {
    if (!this.games.has(game.key) || game.state !== "lobby") return [];

    if (game.players.length === 0) {
      this.games.delete(game.key);
      return this.broadcast(game, "⌛ *LOBBY CLOSED* • Nobody joined.");
    }

    if (game.players.length === 1) {
      game.joinDeadline = now + this.joinWindowMs;
      game.reminded30 = false;
      game.reminded15 = false;
      return this.broadcast(game,
        "⏳ *WAITING FOR ANOTHER PLAYER* • Lobby +60s • No one is eliminated.");
    }

    game.state = "playing";
    game.startedAt = now;
    game.turnDeadline = now + game.turnSeconds * 1000;
    game.currentIndex = 0;
    const current = game.players[game.currentIndex];
    const nextIndex = this.nextActiveIndex(game, game.currentIndex);
    const next = nextIndex >= 0 ? game.players[nextIndex] : null;
    game.turnReminderSent = false;
    const text = [
      "🎮 *WORD CHAIN STARTED*",
      "👥 Players ready: *" + game.players.length + "*",
      "🎯 *First turn:* " + playerLabel(current),
      "➡️ *On deck:* " + (next ? playerLabel(next) : "No next player"),
      "📏 Send an English word with at least *" + game.requiredLength + " letters*.",
      "🔗 Any starting letter • each valid word raises the minimum by 1 (max 12).",
      "⏱ *30 seconds* • one answer only • wrong answers mean elimination"
    ].join("\n");
    return this.broadcast(game, text, mentionsFor(current && current.jid, next && next.jid));
  }

  currentPlayer(game) {
    return game.players[game.currentIndex] || null;
  }

  async handle(chatId, userId, rawText, userName, now = Date.now()) {
    const key = this.keyForChat(chatId);
    const game = this.games.get(key);
    if (!game || !userId || !rawText) return [];

    const text = String(rawText).trim();
    if (!text || text.startsWith(this.prefix())) return [];

    if (game.state === "lobby") {
      if (text.toLowerCase() !== "join") return [];
      const joined = this.join(chatId, userId, userName, now);
      return joined.messages || [];
    }

    if (game.state !== "playing") return [];
    const current = this.currentPlayer(game);
    if (!current || current.jid !== userId || game.processing) return [];

    if (now >= game.turnDeadline) {
      const waitingForFirstWord =
        game.words.length === 0 &&
        this.activePlayers(game).length === game.players.length;
      if (!waitingForFirstWord) {
        return this.eliminateCurrent(game, "ran out of time", now);
      }
      // A late first answer is still accepted while nobody has been eliminated;
      // a delayed start notification must not cause the opening word to be lost.
    }

    const word = text.toLowerCase();
    if (!/^[a-zA-Z]+$/.test(text)) {
      return this.eliminateCurrent(game, "must submit one English word made of letters only", now);
    }
    if (word.length < game.requiredLength) {
      return this.eliminateCurrent(
        game,
        "submitted " + word.length + " letters, but at least " + game.requiredLength + " were required",
        now
      );
    }
    if (game.lastWord && word[0] !== game.lastWord.slice(-1)) {
      return this.eliminateCurrent(
        game,
        "the word must start with *" + game.lastWord.slice(-1).toUpperCase() + "*",
        now
      );
    }
    if (game.used.has(word)) {
      return this.eliminateCurrent(game, "repeated the word *" + word.toUpperCase() + "*", now);
    }

    game.processing = true;
    let valid;
    try {
      valid = await this.dictionaryCheck(word);
    } catch {
      valid = null;
    }

    try {
      if (!this.games.has(game.key) || game.state !== "playing" || this.currentPlayer(game) !== current) return [];
      if (valid === false) {
        return this.eliminateCurrent(game, "*" + word.toUpperCase() + "* is not recognised as an English word", now);
      }

      game.used.add(word);
      game.words.push({ word, playerId: current.jid, playerName: current.name, at: now });
      game.lastWord = word;
      game.requiredLength = Math.min(this.maxWordLength, game.requiredLength + 1);
      game.turnSeconds = Math.max(this.minTurnSeconds, game.turnSeconds - 1);
      const nextIndex = this.nextActiveIndex(game, game.currentIndex);
      if (nextIndex < 0) return this.finishGame(game, current, "", now);
      game.currentIndex = nextIndex;
      game.turnDeadline = now + game.turnSeconds * 1000;
      game.turnReminderSent = false;

      const summary = this.turnSummary(game, "✅ *" + word.toUpperCase() + "* accepted!");
      return this.broadcast(game, summary.text, summary.mentions);
    } finally {
      game.processing = false;
    }
  }

  eliminateCurrent(game, reason, now = Date.now()) {
    if (!this.games.has(game.key) || game.state !== "playing") return [];
    const eliminated = this.currentPlayer(game);
    if (!eliminated) return [];

    // Do not declare a result before anyone has had a readable, real chance
    // to start. If every player is still active and no accepted word exists,
    // a turn timeout is a reminder only; keep the same player and extend it.
    // Once somebody submits an answer (even an invalid one), normal
    // elimination/timeout rules resume.
    if (
      reason === "ran out of time" &&
      game.words.length === 0 &&
      this.activePlayers(game).length === game.players.length
    ) {
      game.turnDeadline = now + game.turnSeconds * 1000;
      game.turnReminderSent = false;
      return this.broadcast(game,
        "⏳ No first word yet — nobody is eliminated. " + playerLabel(eliminated) +
        ", you can try again with a word of at least " + game.requiredLength + " letters.",
        mentionsFor(eliminated.jid));
    }

    eliminated.active = false;
    const survivors = this.activePlayers(game);
    const reasonText = "💥 *" + eliminated.name + "* is eliminated: " + reason + ".";
    if (survivors.length <= 1) {
      return this.finishGame(game, survivors[0] || null, reasonText, now);
    }

    const nextIndex = this.nextActiveIndex(game, game.currentIndex);
    if (nextIndex < 0) return this.finishGame(game, null, reasonText, now);
    game.currentIndex = nextIndex;
    game.turnDeadline = now + game.turnSeconds * 1000;
    game.turnReminderSent = false;
    const summary = this.turnSummary(game, reasonText);
    return this.broadcast(game, summary.text, mentionsFor(eliminated.jid, ...summary.mentions));
  }

  tick(now = Date.now()) {
    const messages = [];
    for (const game of [...this.games.values()]) {
      if (game.state === "lobby") {
        const remaining = game.joinDeadline - now;
        if (remaining > 0 && remaining <= 30_000 && !game.reminded30) {
          game.reminded30 = true;
          messages.push(...this.broadcast(game,
            "⏰ *30s left to join* • Players: *" + game.players.length + "* • Type *join*."));
        }
        if (remaining > 0 && remaining <= 15_000 && !game.reminded15) {
          game.reminded15 = true;
          messages.push(...this.broadcast(game,
            "⏰ *15s left to join* • Players: *" + game.players.length + "* • Type *join*."));
        }
        if (remaining <= 0) messages.push(...this.closeLobby(game, now));
        continue;
      }

      if (game.state === "playing" && !game.processing) {
        const remaining = game.turnDeadline - now;
        if (remaining > 0 && remaining <= 5_000 && !game.turnReminderSent) {
          const current = this.currentPlayer(game);
          if (current) {
            game.turnReminderSent = true;
            const chainRule = game.lastWord
              ? " starting with *" + game.lastWord.slice(-1).toUpperCase() + "*"
              : "";
            messages.push(...this.broadcast(
              game,
              "⏳ *5 SECONDS LEFT!* " + playerLabel(current) +
                ", send one valid word of at least *" + game.requiredLength + " letters*" +
                chainRule + ". One answer only.",
              mentionsFor(current.jid)
            ));
          }
        }
        if (now >= game.turnDeadline) {
          messages.push(...this.eliminateCurrent(game, "ran out of time", now));
        }
      }
    }
    return messages;
  }

  finishGame(game, winner, reason, now = Date.now()) {
    if (!this.games.has(game.key)) return [];
    this.games.delete(game.key);
    game.state = "finished";
    const longest = game.words.reduce(
      (best, item) => !best || item.word.length > best.word.length ? item : best,
      null
    );
    const duration = Math.max(0, Math.floor((game.startedAt === null ? 0 : now - game.startedAt) / 1000));
    const lines = [
      "🏁 *WORD CHAIN — FINAL RESULT*",
      reason || "",
      "",
      winner
        ? "👑 🏆 *GAME CHAMPION: " + winner.name + "* 🏆"
        : "⚖️ *No champion this time.*",
      "👥 Players joined: *" + game.players.length + "*",
      "✅ Total valid words: *" + game.words.length + "*",
      "🔠 Longest word: " + (longest ? "*" + longest.word.toUpperCase() + "* (" + longest.word.length + " letters, by " + cleanName(longest.playerName) + ")" : "None"),
      "📈 Highest required length reached: *" + Math.min(this.maxWordLength, this.startWordLength + game.words.length) + " letters*",
      "⏱ Game duration: *" + Math.floor(duration / 60) + "m " + (duration % 60) + "s*",
      "",
      "Thanks for playing! Start another game with " + this.prefix() + "wcg or " + this.prefix() + "wrg."
    ].filter(Boolean);
    return this.broadcast(game, lines.join("\n"), mentionsFor(winner && winner.jid));
  }

  stop(chatId, userId, isOwner = false) {
    const key = this.keyForChat(chatId);
    const game = this.games.get(key);
    if (!game) {
      return { ok: false, text: "There is no active Word Chain lobby or game in this chat.", messages: [] };
    }
    if (userId !== game.hostId && !isOwner) {
      return {
        ok: false,
        text: "Only the person who started this lobby or the bot owner can cancel it.",
        messages: []
      };
    }
    this.games.delete(key);
    const text = "🛑 *Word Chain cancelled* by " + cleanName(userId === game.hostId ? game.hostName : "the bot owner") + ".";
    return { ok: true, text, messages: this.broadcast(game, text) };
  }
}

export const wordChainGame = new WordChainGame();
export default wordChainGame;
