import {
  extractApiText,
  requestExternalJson,
  unicodeBox,
  withPoweredFooter
} from "../lib/api-client.js";

const MAX_PROMPT = 3500;
const OMEGATECH = "https://api.omegatech.app/api";

function valueAt(payload, paths) {
  for (const path of paths) {
    let value = payload;
    for (const key of path.split(".")) value = value && value[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function requirePrompt(ctx, example = "your question") {
  const query = String(ctx.args || "").trim();
  if (!query) throw new Error("Usage: " + ctx.config.prefix + ctx.command + " " + example);
  if (query.length > MAX_PROMPT) throw new Error("Please keep your input under " + MAX_PROMPT + " characters.");
  return query;
}

async function sendTextResult(ctx, title, body) {
  await ctx.send({
    text: withPoweredFooter(unicodeBox(title, body, { footer: false }), 3600)
  }, false, true);
}

function createChatCommand({ name, title, endpoint, params, paths, description }) {
  return {
    name,
    category: "AI & Chat",
    description,
    run: async ctx => {
      const message = requirePrompt(ctx);
      const payload = await requestExternalJson(endpoint, params(message));
      const answer = valueAt(payload, paths) || extractApiText(payload);
      if (!answer) throw new Error("The AI service did not return a readable answer.");
      await sendTextResult(ctx, title, answer);
    }
  };
}

export default [
  createChatCommand({
    name: "fable5",
    title: "🧠 CLAUDE FABLE 5",
    endpoint: OMEGATECH + "/ai/Secret",
    params: message => ({ action: "chat", message }),
    paths: ["data.reply", "reply", "data.response"],
    description: "Ask the Claude Fable 5 model a question."
  }),
  createChatCommand({
    name: "qwen",
    title: "🧠 QWEN",
    endpoint: OMEGATECH + "/ai/Qwen-Claude-Haiku",
    params: message => ({ message, model: "qwen" }),
    paths: ["answer", "data.answer", "reply", "data.reply", "response"],
    description: "Ask the Qwen model a question."
  }),
  createChatCommand({
    name: "deepseek2",
    title: "🧠 DEEPSEEK V3.2",
    endpoint: OMEGATECH + "/ai/Deepseek",
    params: message => ({ message, model: "v32" }),
    paths: ["answer", "data.answer", "reply", "data.reply"],
    description: "Ask the DeepSeek V3.2 model."
  }),
  createChatCommand({
    name: "deepseek3",
    title: "🧠 DEEPSEEK V4",
    endpoint: OMEGATECH + "/ai/Deepseek2",
    params: message => ({ action: "chat", message, model: "v4" }),
    paths: ["reply", "data.reply", "answer", "data.answer"],
    description: "Ask the DeepSeek V4 model."
  }),
  createChatCommand({
    name: "gemini2",
    title: "🧠 GEMINI 2",
    endpoint: OMEGATECH + "/ai/Gemini2",
    params: message => ({ action: "chat", message }),
    paths: ["data.response", "response", "data.reply"],
    description: "Ask the Gemini 2 model."
  }),
  {
    name: "aidetect",
    category: "AI & Chat",
    description: "Estimate whether supplied text appears AI-generated.",
    run: async ctx => {
      const text = requirePrompt(ctx, "paste text to analyze");
      const payload = await requestExternalJson(OMEGATECH + "/ai/zerochat", {
        action: "detect",
        text
      });
      const data = payload && payload.data || payload || {};
      const feedback = String(data.feedback || data.verdict || "Result unavailable");
      const fake = Number(data.fake_percentage);
      const human = Number(data.is_human);
      const lines = [
        "Verdict: " + feedback,
        "AI likelihood: " + (Number.isFinite(fake) ? fake + "%" : "not provided"),
        "Human likelihood: " + (Number.isFinite(human) ? human + "%" : "not provided"),
        "Words analyzed: " + (Number(data.text_words) || "not provided")
      ];
      if (data.additional_feedback) lines.push("Note: " + String(data.additional_feedback).slice(0, 400));
      await sendTextResult(ctx, "🔎 AI TEXT DETECTOR", lines.join("\n"));
    }
  }
].filter(command => ["deepseek3","gemini2","aidetect"].includes(command.name));