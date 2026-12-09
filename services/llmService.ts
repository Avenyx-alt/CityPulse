/**
 * LLM provider layer used by the AI features (chat + daily AI brief).
 * Gemini if GEMINI_API_KEY is set (free tier), otherwise Anthropic if
 * ANTHROPIC_API_KEY is set. Keys stay on the server.
 */

// Tried in order: if a model is overloaded (503) or rate-limited (429), the next one is used.
const GEMINI_MODELS = [
  process.env.GEMINI_MODEL ?? "gemini-flash-latest",
  "gemini-3.5-flash",
  "gemini-flash-lite-latest",
  "gemini-3.5-flash-lite",
];
const ANTHROPIC_MODEL = process.env.CITYPULSE_MODEL ?? "claude-haiku-5-5";

export type ChatTurn = { role: "user" | "assistant"; content: string };

/** Google Gemini (free tier available at https://aistudio.google.com/apikey). */
export interface LLMOptions {
  /** Ask for a JSON-only reply. */
  json?: boolean;
  maxTokens?: number;
  /** Per-model request timeout, ms (default 25 s). */
  timeoutMs?: number;
  /** Ask "thinking" models to think less (faster answers). */
  lowThinking?: boolean;
}

async function askGemini(
  apiKey: string,
  system: string,
  messages: ChatTurn[],
  opts: LLMOptions = {},
): Promise<string> {
  const errors: string[] = [];
  for (const model of [...new Set(GEMINI_MODELS)]) {
    try {
      return await askGeminiModel(model, apiKey, system, messages, opts);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      errors.push(`${model}: ${msg.slice(0, 120)}`);
      // Only fall through to another model on temporary/unavailable errors.
      if (!/Gemini (429|500|503|404|timeout)|empty reply/.test(msg))
        throw error;
      console.warn(msg.slice(0, 200));
    }
  }
  throw new Error(`All Gemini models failed — ${errors.join(" | ")}`);
}

async function askGeminiModel(
  model: string,
  apiKey: string,
  system: string,
  messages: ChatTurn[],
  opts: LLMOptions,
): Promise<string> {
  let res: Response;
  try {
    res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: messages.map((m) => ({
            role: m.role === "assistant" ? "model" : "user",
            parts: [{ text: m.content }],
          })),
          generationConfig: {
            // Generous budget: "thinking" models spend part of it before answering.
            maxOutputTokens: opts.maxTokens ?? 2048,
            temperature: 0.4,
            ...(opts.json ? { responseMimeType: "application/json" } : {}),
            ...(opts.lowThinking
              ? { thinkingConfig: { thinkingLevel: "low" } }
              : {}),
          },
        }),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 25_000),
      },
    );
  } catch (error) {
    throw new Error(
      `Gemini timeout (${model}): ${error instanceof Error ? error.message : error}`,
    );
  }
  if (!res.ok) {
    const body = await res.text();
    // Older models do not know thinkingLevel: retry once without it.
    if (res.status === 400 && opts.lowThinking && /thinking/i.test(body)) {
      return askGeminiModel(model, apiKey, system, messages, {
        ...opts,
        lowThinking: false,
      });
    }
    throw new Error(`Gemini ${res.status}: ${body}`);
  }
  const json = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  const text = (json.candidates?.[0]?.content?.parts ?? [])
    .map((p) => p.text ?? "")
    .join("")
    .trim();
  if (!text) throw new Error(`Gemini empty reply (${model})`);
  return text;
}

/** Anthropic Claude (paid API). */
async function askAnthropic(
  apiKey: string,
  system: string,
  messages: ChatTurn[],
  opts: LLMOptions = {},
): Promise<string> {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: ANTHROPIC_MODEL,
      max_tokens: opts.maxTokens ?? 1024,
      system,
      messages,
    }),
    signal: AbortSignal.timeout(25_000),
  });
  if (!res.ok) throw new Error(`Anthropic ${res.status}: ${await res.text()}`);
  const json = (await res.json()) as {
    content?: { type: string; text?: string }[];
  };
  return (json.content ?? [])
    .filter((c) => c.type === "text")
    .map((c) => c.text ?? "")
    .join("")
    .trim();
}

export function hasLLM(): boolean {
  return Boolean(process.env.GEMINI_API_KEY || process.env.ANTHROPIC_API_KEY);
}

/** Ask the configured LLM. Throws if no key is configured or all models fail. */
export async function askLLM(
  system: string,
  messages: ChatTurn[],
  opts: LLMOptions = {},
): Promise<string> {
  const geminiKey = process.env.GEMINI_API_KEY;
  if (geminiKey) return askGemini(geminiKey, system, messages, opts);
  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  if (anthropicKey) return askAnthropic(anthropicKey, system, messages, opts);
  throw new Error("No LLM API key configured");
}

/** Extract the first JSON object from a model reply (handles ```json fences). */
export function extractJson(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("No JSON in model reply");
  return JSON.parse(text.slice(start, end + 1));
}
