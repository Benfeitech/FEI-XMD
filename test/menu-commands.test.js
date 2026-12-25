import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";

import config from "../config/bot.config.js";
import theme from "../config/theme.config.js";
import { loadCommands } from "../handlers/command-loader.js";
import { buildMenu } from "../lib/menu.js";

const expectedTitles = [
  "🏠 ɢᴇɴᴇʀᴀʟ",
  "🧰 ᴜᴛɪʟɪᴛɪᴇs",
  "🧠 ᴀɪ ᴄʜᴀᴛ",
  "🎨 ᴀɪ ᴍᴇᴅɪᴀ",
  "📰 ɴᴇᴡs ᴅᴇsᴋ",
  "👥 ɢʀᴏᴜᴘ ᴛᴏᴏʟs",
  "📥 ᴅᴏᴡɴʟᴏᴀᴅs",
  "🎮 ғᴜɴ ɢᴀᴍᴇs",
  "🎉 ғᴜɴ ᴍɪx",
  "🌸 ᴀɴɪᴍᴇ ɪɴғᴏ",
  "🖼 ᴀɴɪᴍᴇ ᴀʀᴛ",
  "🎞 ᴀɴɪᴍᴇ ɢɪғs",
  "💞 ᴀɴɪᴍᴇ ʀᴇᴀᴄᴛɪᴏɴs",
  "⚡ ᴀɴɪᴍᴇ ᴍᴏᴠᴇs",
  "🖼 ᴄᴀɴᴠᴀs ᴛᴏᴏʟs",
  "🛠️ ᴍᴇᴅɪᴀ ᴛᴏᴏʟs",
  "🔒 ᴄʜᴀᴛ ᴘʀɪᴠᴀᴄʏ",
  "📱 sᴛᴀᴛᴜs ᴛᴏᴏʟs",
  "👑 ᴏᴡɴᴇʀ ᴛᴏᴏʟs"
];

test("all selected public commands are loaded without collisions", async () => {
  const { commands, lookup } = await loadCommands(path.resolve("commands"));
  const count = category => commands.filter(command => command.category === category).length;

  assert.ok(count("General") >= 11, "missing baseline General commands");
  assert.equal(count("Utilities"), 15, "the public Utilities menu must contain exactly 15 new commands");
  assert.ok(count("AI & Chat") >= 11, "missing baseline AI & Chat commands");
  assert.ok(count("AI Media") >= 8, "missing baseline AI Media commands");
  assert.ok(count("News") >= 11, "missing baseline News commands");
  assert.ok(count("Group") >= 23, "missing baseline Group commands");
  assert.ok(count("Downloads") >= 9, "missing baseline Downloads commands");
  assert.ok(count("Games") >= 9, "missing baseline Games commands");
  assert.ok(count("Fun") >= 17, "missing baseline Fun commands");
  assert.ok(count("Anime Info") >= 16, "missing baseline Anime Info commands");
  assert.ok(count("Anime Rankings") >= 11, "missing baseline Anime Rankings commands");
  assert.ok(count("Anime Random") >= 4, "missing baseline Anime Random commands");
  assert.ok(count("Anime Tools") >= 1, "missing baseline Anime Tools commands");
  assert.ok(count("Anime Images") >= 4, "missing baseline Anime Images commands");
  assert.ok(count("Anime GIFs") >= 52, "missing baseline Anime GIFs commands");
  assert.ok(count("Canvas") >= 2, "missing baseline Canvas commands");
  assert.ok(count("Media & Tools") >= 3, "missing baseline Media & Tools commands");
  assert.ok(count("Chat & Privacy") >= 2, "missing baseline Chat & Privacy commands");
  assert.ok(count("Status") >= 8, "missing baseline Status commands");
  assert.ok(count("Owner") >= 1, "missing baseline Owner commands");
  assert.ok(commands.length > 203, "Mini command modules were not added to the public build");

  for (const name of [
    "menu", "help", "ping", "alive", "owner", "support", "time", "date", "version", "jid", "whoami",
    "age", "countdown", "unit", "timezone", "password", "uuid", "json", "base64", "dns", "textstats", "hash", "reverse", "case", "binary", "urlparse",
    "ai", "ask", "gpt", "chatgpt", "mathgpt", "deepseek", "translate", "summarize", "fable5", "qwen", "deepseek2", "wormgpt",
    "sora", "flux", "pollination", "tts", "tts2", "tts3", "tts4", "tts5",
    "news", "aljazeera", "cnn", "bbc", "guardian", "npr", "nytimes", "foxnews", "skynews", "dw", "punchnews",
    "welcome", "goodbye", "groupinfo", "groupjid", "getgcpp", "groupcount", "groupstats", "admins", "tagall", "link", "groupname", "groupdesc", "close", "open", "revoke", "resetlink", "kick", "remove", "add", "promote", "demote", "leave", "antilink", "warn", "warnlist", "gcstatus", "groupstatus", "gcstatusdm", "dmgcstatus", "autostatus", "autoview", "statusreact", "statusreactmode", "statusreactkeys", "antidelete", "antidel", "vv", "vv2",
    "aio", "fb", "twitter", "instagram", "ytmp4", "tiktok", "play2", "ytsearch", "video",
    "calc", "poll", "coinflip", "dice", "8ball", "choose", "trivia", "riddle", "activity", "pokemon",
    "joke", "dadjoke", "progjoke", "chuck", "fact2", "catfact", "dog", "cat", "fox", "advice", "quote2", "meme", "numfact", "history", "wiki", "nasa",
    "animemenu", "anime", "manga", "character", "charpic", "staff", "studio", "recommend", "episodes", "animechars", "trailer", "pictures", "streaming", "review", "genres", "genre",
    "topanime", "topmanga", "popular", "favorite", "airing", "upcoming", "trending", "season", "topchars", "schedule", "nextep",
    "randomanime", "randommanga", "randomchar", "animequote", "whatanime", "waifu2", "husbando", "neko", "kitsune",
    "angry", "baka", "bleh", "blowkiss", "blush", "bored", "carry", "clap", "confused", "cry", "cuddle", "dance", "facepalm", "feed", "handhold", "handshake", "happy", "highfive",
    "hug", "kabedon", "kiss", "lappillow", "laugh", "lurk", "nod", "nom", "nope", "nya", "pat", "peck", "poke", "pout", "run", "salute", "shake",
    "shocked", "shrug", "sip", "sleep", "smile", "smug", "spin", "stare", "teehee", "think", "thumbsup", "tickle", "wag", "wave", "wink", "yawn", "yeet",
    "wndwqute", "canvasquote", "lyrics", "privacy", "statusdraft", "statusideas", "runtime",
    "gpt6", "deepseekflash", "deepseek4", "deepseekv4", "nova", "novaai", "bibleai", "quranai", "fluxpro",
    "deepseek3", "gemini2", "aidetect", "kick2", "shoot", "slap", "tableflip", "echo", "say", "quoted", "react",
    "tiktok2", "addmeta", "addai", "addmetaai", "removemeta", "removeai", "removemetaai",
    "antiedit", "banchecker", "pollres", "unsend", "pin", "unpin", "archive", "unarchive", "unmutechat",
    "readchat", "unreadchat", "star", "unstar", "forward", "mutechat", "disappear", "block", "unblock",
    "theme", "bubblecolor", "wallpaper", "themecheck", "vcf", "contactgain", "gitclone", "onlineusers",
    "roast", "lore", "tldr", "ghost", "top", "tiktokstalk", "ssweb", "bible", "pp",
    "sendvv", "vvinfo", "ownerinfo", "botinfo", "settings", "setprefix", "mode", "public", "private", "restart",
    "autoreact", "reactmode", "reactkeys", "anticall", "prvset", "readreceipt",
    "typing", "recording", "autotype", "online", "alwayson", "autorec", "pres", "status", "statusinfo", "statusmention",
    "audsticker", "audiosticker", "saudio", "save", "sticker", "groups", "vvt", "viewoncetext", "vvtext", "vn2text", "wcg", "wrg"
  ]) {
    assert.ok(lookup.has(name), "missing command " + name);
  }
});

test("custom, canvas and channel-management commands remain private", async () => {
  const { lookup } = await loadCommands(path.resolve("commands"));
  for (const name of [
    "channel", "channeljid", "cvote", "massvote", "creact", "massreact",
    "msessions", "cfollow", "cunfollow", "channels", "cstatus", "cpost",
    "fakemsg", "fakettc", "meme2", "fakeff", "fakeffduo", "ffgirl", "edit", "bite", "bonk"
  ]) {
    assert.equal(lookup.has(name), false, "excluded command was registered: " + name);
  }
  assert.equal(lookup.get("punch")?.category, "News", "the short Punch Nigeria news alias must remain a news command");
  assert.equal(theme.sections.some(section => section.key === "Channel"), false);
});

test("all 18 section titles appear in the reference order with no Channel section", async () => {
  const { commands } = await loadCommands(path.resolve("commands"));
  const menu = buildMenu({ commands, config, theme });
  const positions = expectedTitles.map(title => menu.indexOf(title));

  assert.equal(theme.sections.length, 19);
  assert.ok(positions.every(position => position >= 0));
  assert.ok(positions.every((position, index) => index === 0 || positions[index - 1] < position));
  assert.equal(menu.includes("📢 ᴄʜᴀɴɴᴇʟ"), false);
  for (const command of ["age", "countdown", "unit", "timezone", "password", "uuid", "json", "base64", "dns", "textstats", "hash", "reverse", "case", "binary", "urlparse", "news", "groupinfo", "aio", "trivia", "joke", "anime", "waifu2", "wave", "wndwqute", "lyrics", "privacy", "statusdraft", "runtime"]) {
    assert.ok(menu.includes(config.prefix + command), "menu does not display " + command);
  }
});

test("uses the official FEI XMD artwork, pairing portal, newsletter identity and single owner", () => {
  assert.equal(config.name, "FEI XMD");
  assert.equal(config.version, "2.0.1");
  assert.equal(config.ownerName, "Benfei Tech");
  assert.equal(config.ownerNumber, "2349060715145");
  assert.deepEqual(Array.from(config.ownerNumbers), ["2349060715145"]);
  assert.equal(config.ownerNumbers.length, 1);
  assert.equal(config.channel.name, "𝐁𝐄𝐍𝐅𝐄𝐈 𝐓𝐄𝐂𝐇 ™");
  assert.equal(config.channel.jid, "120363430518511561@newsletter");
  assert.equal(config.imageUrl, "https://res.cloudinary.com/dqqyvozdw/image/upload/v1792848652/arbeimjfqkkfpn9zvfhf.png");
  assert.equal(config.botUrl, "https://fei-xmd.benfeilab.com");
});

test("the menu sends the artwork and complete command menu in one message", async () => {
  const { commands } = await loadCommands(path.resolve("commands"));
  const menuCommand = commands.find(command => command.name === "menu");
  const sent = [];
  const ctx = {
    config,
    theme,
    commands,
    send: async payload => sent.push({ type: "media", payload }),
    reply: async payload => sent.push({ type: "text", payload })
  };

  await menuCommand.run(ctx);
  assert.equal(sent.length, 1, "the menu must be a single WhatsApp message");
  assert.equal(sent[0].type, "media");
  assert.equal(sent[0].payload.image.url, config.imageUrl);
  assert.ok(sent[0].payload.caption.includes("🏠 ɢᴇɴᴇʀᴀʟ"));
  assert.ok(sent[0].payload.caption.includes(config.prefix + "ai"));
  assert.ok(sent[0].payload.caption.includes("👑 ᴏᴡɴᴇʀ ᴛᴏᴏʟs"));
  assert.equal(sent[0].payload.caption.includes("📢 ᴄʜᴀɴɴᴇʟ"), false);
});
