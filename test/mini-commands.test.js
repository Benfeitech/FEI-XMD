import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";

import { loadCommands } from "../handlers/command-loader.js";

test("Mini public feature ports load without collisions", async () => {
  const { lookup } = await loadCommands(path.resolve("commands"));
  const required = [
    "gpt6", "deepseek3", "deepseekflash", "gemini2", "aidetect", "nova",
    "bibleai", "quranai", "fluxpro", "addmeta", "removemeta",
    "kick2", "shoot", "slap", "tableflip",
    "echo", "quoted", "react", "tiktok2",
    "antiedit", "banchecker", "pollres", "unsend", "pin", "unpin",
    "archive", "unarchive", "unmutechat", "readchat", "unreadchat",
    "star", "unstar", "forward", "mutechat", "disappear", "block", "unblock",
    "theme", "bubblecolor", "wallpaper", "themecheck",
    "vcf", "gitclone", "onlineusers", "roast", "lore", "tldr", "ghost", "top",
    "tiktokstalk", "ssweb", "bible", "pp", "sendvv", "vvinfo",
    "ban", "unban", "ownerinfo", "settings", "setprefix", "mode", "public",
    "private", "restart", "autoreact", "reactmode", "reactkeys", "anticall",
    "prvset", "readreceipt", "typing", "recording", "autotype", "online",
    "autorec", "pres", "status", "statusinfo", "statusmention",
    "audsticker", "save", "sticker", "groups", "vvt", "vn2text", "wcg", "wrg"
  ];
  for (const name of required) {
    assert.ok(lookup.has(name), "missing Mini feature port: " + name);
  }
});

test("Mini private-only custom, canvas and channel-management commands stay excluded", async () => {
  const { lookup } = await loadCommands(path.resolve("commands"));
  const excluded = [
    "fakemsg", "feitag", "hello", "receipt", "replacemsg", "vanish",
    "fakettc", "nokiamsg", "meme2", "fakeff", "fakeffduo", "iqc", "ffgirl",
    "cvote", "massvote", "creact", "massreact", "msessions",
    "cfollow", "cunfollow", "channels", "cstatus", "cpost",
    "channel", "channeljid"
  ];
  for (const name of excluded) {
    assert.equal(lookup.has(name), false, "private-only command became public: " + name);
  }
});
