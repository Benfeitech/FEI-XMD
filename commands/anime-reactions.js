import { POWERED_FOOTER, unicodeBox, withPoweredFooter } from "../lib/api-client.js";

const NEKOS_ROOT = "https://nekos.best/api/v2";
const APP_HEADERS = {
  "user-agent": "BenfeiAnime (https://benfeitech.com)",
  accept: "application/json"
};
const TIMEOUT_MS = 20000;

export const ANIME_REACTION_COMMAND_NAMES = Object.freeze([
  "hug", "kabedon", "kick2", "kiss", "lappillow", "laugh", "lurk", "nod", "nom", "nope",
  "nya", "pat", "peck", "poke", "pout", "punch", "run", "salute", "shake", "shoot"
]);

export const ANIME_MOVE_COMMAND_NAMES = Object.freeze([
  "shocked", "shrug", "sip", "slap", "sleep", "smile", "smug", "spin", "stare",
  "tableflip", "teehee", "think", "thumbsup", "tickle", "wag", "wave", "wink", "yawn", "yeet"
]);

async function getReaction(name) {
  let response;
  try {
    response = await fetch(NEKOS_ROOT + "/" + encodeURIComponent(name), {
      headers: APP_HEADERS,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "follow"
    });
  } catch (error) {
    throw new Error(error && error.name === "TimeoutError"
      ? "The anime reaction service took too long to respond."
      : "Could not reach the anime reaction service. Try again later.");
  }

  if (!response.ok) {
    throw new Error(response.status === 429
      ? "The anime reaction service is busy. Wait a moment and try again."
      : "The anime reaction service returned HTTP " + response.status + ".");
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error("The anime reaction service returned unreadable data.");
  }

  const item = payload && Array.isArray(payload.results) ? payload.results[0] : null;
  if (!item || !item.url) throw new Error("No GIF was returned for this reaction.");
  let parsed;
  try {
    parsed = new URL(String(item.url));
  } catch {
    throw new Error("The anime reaction service returned an invalid media URL.");
  }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol !== "https:" || !(host === "nekos.best" || host.endsWith(".nekos.best"))) {
    throw new Error("The anime reaction service returned an unsupported media URL.");
  }
  return parsed.href;
}

function makeReactionCommand(name, category) {
  return {
    name,
    category,
    description: "Send an anime reaction GIF: " + name + ".",
    run: async ctx => {
      try {
        await ctx.reply("⏳ _Fetching an anime reaction GIF. Please wait..._", false);
        const url = await getReaction(name);
        await ctx.reply(
          unicodeBox("🎞 " + name.toUpperCase(), "Here is your anime reaction.", { footer: true }),
          false
        );
        await ctx.send({
          video: { url },
          gifPlayback: true,
          caption: withPoweredFooter("🎞 *" + name.toUpperCase() + "*", 900)
        }, false, true);
      } catch (error) {
        const message = String(error && error.message || "The reaction could not be loaded.").slice(0, 220);
        console.warn("Anime reaction ." + name + " failed:", message);
        await ctx.reply("⚠️ " + message + "\n" + POWERED_FOOTER, false);
      }
    }
  };
}

export default [
  ...ANIME_REACTION_COMMAND_NAMES.map(name => makeReactionCommand(name, "Anime Reactions")),
  ...ANIME_MOVE_COMMAND_NAMES.map(name => makeReactionCommand(name, "Anime Moves"))
].filter(command => ["kick2","shoot","slap","tableflip"].includes(command.name));