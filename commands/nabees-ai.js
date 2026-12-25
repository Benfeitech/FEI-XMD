import {
  requestNabeesJson,
  unicodeBox,
  withPoweredFooter,
  validateHttpUrl
} from "../lib/api-client.js";

const MAX_PROMPT = 3500;

function promptFrom(ctx, example = "your question") {
  const prompt = String(ctx.args || "").trim();
  if (!prompt) throw new Error("Usage: " + ctx.config.prefix + ctx.command + " " + example);
  if (prompt.length > MAX_PROMPT) throw new Error("Please keep your prompt under " + MAX_PROMPT + " characters.");
  return prompt;
}

function responseText(payload, model) {
  const answer = String(payload?.response || "").trim();
  if (!answer) {
    throw new Error(model + " did not return a readable response.");
  }
  return answer;
}

async function sendText(ctx, title, body) {
  await ctx.reply(
    withPoweredFooter(unicodeBox(title, body, { footer: false }), 3800),
    false,
    true
  );
}

function createChatCommand({ name, aliases = [], title, endpoint, description, example }) {
  return {
    name,
    aliases,
    category: "AI & Chat",
    description,
    run: async ctx => {
      const prompt = promptFrom(ctx, example || "your question");
      const payload = await requestNabeesJson(endpoint, { q: prompt }, 90000);
      await sendText(ctx, title, responseText(payload, title));
    }
  };
}

export default [
  createChatCommand({
    name: "gpt6",
    title: "🧠 GPT-6",
    endpoint: "ai/gpt5-luna",
    description: "Ask the GPT-5 Luna model through the NabeesTech AI service."
  }),
  createChatCommand({
    name: "deepseek",
    title: "🧠 DEEPSEEK V3.2",
    endpoint: "ai/deepseek-v3-2",
    description: "Ask the DeepSeek V3.2 model."
  }),
  createChatCommand({
    name: "deepseekflash",
    aliases: ["deepseek4", "deepseekv4"],
    title: "🧠 DEEPSEEK V4 FLASH",
    endpoint: "ai/deepseek-v4-flash",
    description: "Ask the DeepSeek V4 Flash model."
  }),
  createChatCommand({
    name: "nova",
    aliases: ["novaai"],
    title: "✨ NOVA AI",
    endpoint: "ai/nova",
    description: "Ask Nova AI a question."
  }),
  createChatCommand({
    name: "bibleai",
    title: "📖 BIBLE AI",
    endpoint: "ai/bibleai",
    description: "Ask Bible AI a question."
  }),
  createChatCommand({
    name: "quranai",
    title: "☪️ QURAN AI",
    endpoint: "ai/quranai",
    description: "Ask Quran AI a question."
  }),
  {
    name: "fluxpro",
    category: "AI Media",
    description: "Generate an image with Flux 1.1 Pro from a text prompt.",
    run: async ctx => {
      const prompt = promptFrom(ctx, "describe the image you want");
      await ctx.reply(unicodeBox(
        "🎨 FLUX 1.1 PRO",
        "📝 Prompt: " + prompt.slice(0, 700) + "\n\nGenerating your image...",
        { footer: false }
      ));
      const payload = await requestNabeesJson("ai/flux-1-1-pro", {
        prompt,
        width: 1024,
        height: 1024,
        nologo: true,
        format: "jpg",
        timeoutMs: 120000,
        maxAttempts: 2
      }, 150000);
      const rawImageUrl = String(payload?.image_url || "").trim();
      if (!rawImageUrl) throw new Error("Flux 1.1 Pro did not return an image URL.");
      const imageUrl = validateHttpUrl(rawImageUrl, "generated image");
      await ctx.send({
        image: { url: imageUrl },
        caption: withPoweredFooter(unicodeBox(
          "✅ FLUX 1.1 PRO IMAGE",
          "📝 Prompt: " + prompt.slice(0, 700),
          { footer: false }
        ), 900)
      }, false, true);
    }
  }
].filter(command => ["gpt6","deepseekflash","nova","bibleai","quranai","fluxpro"].includes(command.name));