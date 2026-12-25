import { requestNabeesJson } from "./api-client.js";

const OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions";
const OPENAI_TRANSCRIPTION_URL = "https://api.openai.com/v1/audio/transcriptions";
const FALLBACK_PROMPT_LIMIT = 14000;

function compactPrompt(prompt, maxLength = FALLBACK_PROMPT_LIMIT) {
  const source = String(prompt || "").trim();
  if (source.length <= maxLength) return source;
  const markers = ["TARGET'S RECENT MESSAGES:\n", "GROUP CHAT HISTORY:\n"];
  const marker = markers.map(value => ({ value, index: source.lastIndexOf(value) }))
    .filter(item => item.index >= 0).sort((first, second) => second.index - first.index)[0];
  if (!marker) return source.slice(-maxLength);
  const header = source.slice(0, marker.index + marker.value.length);
  const budget = Math.max(300, maxLength - header.length - 55);
  return header + "[Earlier messages omitted to fit this API request. Most recent messages follow.]\n" +
    source.slice(marker.index + marker.value.length).slice(-budget);
}

async function readApiError(response, fallback) {
  try {
    const payload = await response.json();
    return String(payload && (payload.error && (payload.error.message || payload.error) || payload.message) || fallback).slice(0, 260);
  } catch {
    return fallback;
  }
}

export async function askAI(prompt, options = {}) {
  const source = String(prompt || "").trim();
  if (!source) throw new Error("The AI prompt is empty.");
  const apiKey = String(process.env.OPENAI_API_KEY || "").trim();
  const timeoutMs = Math.max(10000, Number(options.timeoutMs) || 60000);

  if (apiKey) {
    const response = await fetch(OPENAI_CHAT_URL, {
      method: "POST",
      headers: {
        authorization: "Bearer " + apiKey,
        "content-type": "application/json",
        accept: "application/json"
      },
      body: JSON.stringify({
        model: String(process.env.FEI_AI_MODEL || "gpt-4o-mini"),
        messages: [{ role: "user", content: compactPrompt(source, 45000) }],
        temperature: 0.7,
        max_tokens: Math.max(100, Math.min(2200, Number(options.maxTokens) || 900))
      }),
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!response.ok) throw new Error("OpenAI request failed: " + await readApiError(response, "The AI request could not be completed."));
    const payload = await response.json();
    const answer = String(payload && payload.choices && payload.choices[0] &&
      payload.choices[0].message && payload.choices[0].message.content || "").trim();
    if (!answer) throw new Error("The AI service did not return a readable answer.");
    return answer;
  }

  const payload = await requestNabeesJson("ai/gpt5-luna", { q: compactPrompt(source) }, timeoutMs);
  const answer = String(payload?.response || "").trim();
  if (!answer) throw new Error("The configured AI service did not return a readable answer.");
  return answer;
}

export function hasWhisperApiKey() {
  return Boolean(String(process.env.OPENAI_API_KEY || "").trim());
}

export async function transcribeAudioWithWhisper(buffer, options = {}) {
  const apiKey = String(process.env.OPENAI_API_KEY || "").trim();
  if (!apiKey) throw new Error("Whisper transcription requires OPENAI_API_KEY in the bot environment.");
  if (!buffer || !buffer.length) throw new Error("The voice note downloaded as an empty file.");
  if (buffer.length > 24 * 1024 * 1024) throw new Error("This voice note is too large for the transcription service (24 MB maximum).");

  const mimetype = String(options.mimetype || "audio/ogg").split(";")[0].trim().toLowerCase();
  const extensionByType = {
    "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/mp3": "mp3",
    "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/wav": "wav",
    "audio/x-wav": "wav", "audio/webm": "webm", "video/mp4": "mp4"
  };
  const filename = "voice-note." + (extensionByType[mimetype] || "ogg");
  const form = new FormData();
  form.append("file", new Blob([buffer], { type: mimetype || "audio/ogg" }), filename);
  form.append("model", String(process.env.FEI_WHISPER_MODEL || "whisper-1"));

  const response = await fetch(OPENAI_TRANSCRIPTION_URL, {
    method: "POST",
    headers: { authorization: "Bearer " + apiKey, accept: "application/json" },
    body: form,
    signal: AbortSignal.timeout(Math.max(15000, Number(options.timeoutMs) || 90000))
  });
  if (!response.ok) throw new Error("Whisper transcription failed: " + await readApiError(response, "The transcription service could not process this voice note."));
  const payload = await response.json();
  const transcript = String(payload && payload.text || "").trim();
  if (!transcript) throw new Error("Whisper returned an empty transcript. The voice note may be silent or unclear.");
  return transcript;
}
