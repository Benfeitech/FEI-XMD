# Command modules

The public command library is organised into **19 menu sections**. The General Utilities section adds 15 commands that do not require API keys, third-party accounts, or additional npm packages.

| Menu section | Command names |
| --- | --- |
| General | menu, help, ping, alive, owner, support, time, date, version, jid, whoami |
| General Utilities | age, countdown, unit, timezone, password, uuid, json, base64, dns, textstats, hash, reverse, case, binary, urlparse |
| AI Chat | ai, ask, gpt, chatgpt, mathgpt, deepseek, translate, summarize, fable5, qwen, deepseek2 |
| AI Media | flux, pollination, tts, tts2, tts3, tts4, tts5 |
| News Desk | news, aljazeera, cnn, bbc, guardian, npr, nytimes, foxnews, skynews, dw, punchnews |
| Group Tools | welcome, goodbye, groupinfo, groupjid, getgcpp, groupcount, groupstats, admins, tagall, link, groupname, groupdesc, close, open |
| Downloads | aio, fb, twitter, instagram, ytmp4, tiktok, play2, ytsearch, video |
| Fun Games | calc, poll, coinflip, dice, 8ball, choose, trivia, riddle, activity, pokemon |
| Fun Mix | joke, dadjoke, progjoke, chuck, fact2, catfact, dog, cat, fox, advice, quote2, meme, numfact, history, wiki, nasa |
| Anime Info | animemenu, anime, manga, character, charpic, staff, studio, recommend, episodes, animechars, trailer, pictures, streaming, review, genres, genre, topanime, topmanga, popular, favorite, airing, upcoming, trending, season, topchars, schedule, nextep |
| Anime Art | randomanime, randommanga, randomchar, animequote, whatanime, waifu2, husbando, neko, kitsune |
| Anime GIFs | angry, baka, bleh, blowkiss, blush, bored, carry, clap, confused, cry, cuddle, dance, facepalm, feed, handhold, handshake, happy, highfive |
| Anime Reactions | hug, kabedon, kiss, lappillow, laugh, lurk, nod, nom, nope, nya, pat, peck, poke, pout, run, salute, shake |
| Anime Moves | shocked, shrug, sip, sleep, smile, smug, spin, stare, teehee, think, thumbsup, tickle, wag, wave, wink, yawn, yeet |
| Canvas Tools | wndwqute, canvasquote |
| Media Tools | lyrics |
| Chat Privacy | privacy |
| Status Tools | statusdraft, statusideas |
| Owner Tools | runtime |

The General Utilities commands use Node.js built-ins. They do not require API keys or third-party accounts; `.dns` uses the server's configured DNS resolver. The Channel menu section, its commands and channel-specific integrations are deliberately absent.

Public-release exclusions include participant-management actions, group invite reset, live-presence tracking, private group-history collection and summaries, Meta AI participant automation, anti-delete/anti-edit monitoring, read-receipt controls, view-once recovery, automatic status viewing/reacting, fake private-message canvases and owner/session administration. The Chat Privacy command is informational only; Status Tools draft text locally; Owner Tools exposes only a read-only uptime summary. Welcome/goodbye messages are disabled by default and the group greeting settings do not collect chat history.

Each JavaScript module default-exports one command object or an array of command objects. A command object uses this shape:

    export default {
      name: "example",
      aliases: ["ex"],
      category: "General",
      description: "A short description shown in the menu.",
      async run(ctx) {
        await ctx.reply("Example response.");
      }
    };

The runtime context provides:

- ctx.sock — the active normal WhiskeySockets Baileys socket.
- ctx.msg — the original Baileys message.
- ctx.jid — the chat JID.
- ctx.senderJid — the sender JID.
- ctx.text — the message text after removing the prefix.
- ctx.commandName and ctx.command — the matched command name.
- ctx.args — the remaining argument string.
- ctx.commands — all loaded command definitions.
- ctx.config and ctx.theme — bot configuration and menu theme.
- ctx.owner — whether the sender matches a configured owner number.
- ctx.connectionOpen — whether the WhatsApp connection is open.
- ctx.buildMenu() — render the configured menu.
- ctx.reply(content, options) — send a reply, quoting the source message by default; pass { quoted: false } or false to disable quoting.
- ctx.send(content, options) — send a message without automatically quoting the source.

Use the installed normal WhiskeySockets Baileys API. Do not introduce fork-only methods or assumptions.
