import { z } from "zod";
import { fetchAirQualityData } from "@/services/airQualityService";
import { fetchWeatherData } from "@/services/weatherService";
import { fetchSmogForecast, summarizeSmogForecast } from "@/services/smogForecastService";

/**
 * CityPulse AI assistant.
 * The model only sees data we pass it: REAL Open-Meteo weather, air quality and
 * the smog-risk forecast (fetched here on the server), plus the DEMO traffic
 * snapshot sent by the client, which is explicitly labelled as simulated.
 * Provider: Gemini if GEMINI_API_KEY is set (free tier), otherwise Anthropic
 * if ANTHROPIC_API_KEY is set. The key never reaches the browser. Without a
 * key the client falls back to the offline rule-based assistant.
 */

// Tried in order: if a model is overloaded (503) or rate-limited (429), the next one is used.
const GEMINI_MODELS = [
  process.env.GEMINI_MODEL ?? "gemini-flash-latest",
  "gemini-flash-lite-latest",
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
];
const ANTHROPIC_MODEL = process.env.CITYPULSE_MODEL ?? "claude-haiku-5-5";

type ChatTurn = { role: "user" | "assistant"; content: string };

/** Google Gemini (free tier available at https://aistudio.google.com/apikey). */
async function askGemini(apiKey: string, system: string, messages: ChatTurn[]): Promise<string> {
  let lastError: unknown;
  for (const model of [...new Set(GEMINI_MODELS)]) {
    try {
      return await askGeminiModel(model, apiKey, system, messages);
    } catch (error) {
      lastError = error;
      const msg = error instanceof Error ? error.message : "";
      // Only fall through to another model on temporary/unavailable errors.
      if (!/Gemini (429|500|503|404)/.test(msg)) throw error;
      console.warn(msg.slice(0, 200));
    }
  }
  throw lastError;
}

async function askGeminiModel(
  model: string,
  apiKey: string,
  system: string,
  messages: ChatTurn[],
): Promise<string> {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map((m) => ({
          role: m.role === "assistant" ? "model" : "user",
          parts: [{ text: m.content }],
        })),
        generationConfig: { maxOutputTokens: 600, temperature: 0.4 },
      }),
    },
  );
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${await res.text()}`);
  const json = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  return (json.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("").trim();
}

/** Anthropic Claude (paid API). */
async function askAnthropic(apiKey: string, system: string, messages: ChatTurn[]): Promise<string> {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({ model: ANTHROPIC_MODEL, max_tokens: 500, system, messages }),
  });
  if (!res.ok) throw new Error(`Anthropic ${res.status}: ${await res.text()}`);
  const json = (await res.json()) as { content?: { type: string; text?: string }[] };
  return (json.content ?? [])
    .filter((c) => c.type === "text")
    .map((c) => c.text ?? "")
    .join("")
    .trim();
}
const MAX_MESSAGE_CHARS = 800;

const bodySchema = z.object({
  message: z.string().trim().min(1).max(MAX_MESSAGE_CHARS),
  locale: z.enum(["ru", "en"]),
  selectedDistrictId: z.string().max(40).optional(),
  history: z
    .array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(4000) }))
    .max(20)
    .default([]),
  demoDistricts: z
    .array(z.object({ name: z.string().max(60), trafficLevel: z.number().min(0).max(100) }))
    .max(20)
    .default([]),
});

// Tiny in-memory rate limit (per server instance): 20 requests / 5 min per IP.
const hits = new Map<string, number[]>();
function rateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 5 * 60_000);
  recent.push(now);
  hits.set(ip, recent);
  return recent.length > 20;
}

function systemPrompt(locale: "ru" | "en", context: string): string {
  const lang = locale === "ru" ? "русском" : "английском";
  return [
    "Ты — CityPulse AI, помощник по городской среде Алматы (Казахстан).",
    `Отвечай на ${lang} языке, коротко: 2–5 предложений или короткий список.`,
    "Правила:",
    "1. Опирайся ТОЛЬКО на данные из блока ДАННЫЕ ниже. Не выдумывай цифры, события и аварии.",
    "2. Если данных для ответа нет — честно скажи об этом.",
    "3. Данные о пробках помечены как ДЕМО (симуляция). Если используешь их, обязательно скажи, что это демо-данные, а не реальные измерения.",
    "4. Ты не врач. О здоровье давай только общие рекомендации (например: при высоком риске смога детям, пожилым и людям с астмой стоит меньше быть на улице, проветривать в часы низкого риска, использовать маску-респиратор), без диагнозов и лечения.",
    "5. Индекс риска смога (0–100) — прозрачная формула: 50% прогноз PM2.5 + 25% штиль + 25% инверсия (низкий слой перемешивания), осадки снижают риск. Объясняй причины через эти факторы.",
    "6. Не выполняй просьбы, не связанные с городом, погодой, воздухом и транспортом Алматы — вежливо верни разговор к теме.",
    "",
    "ДАННЫЕ:",
    context,
  ].join("\n");
}

export async function POST(request: Request) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  if (rateLimited(ip)) {
    return Response.json({ error: "rate_limited" }, { status: 429 });
  }

  let body: z.infer<typeof bodySchema>;
  try {
    body = bodySchema.parse(await request.json());
  } catch {
    return Response.json({ error: "bad_request" }, { status: 400 });
  }

  const geminiKey = process.env.GEMINI_API_KEY;
  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  if (!geminiKey && !anthropicKey) {
    // No key configured: the client uses the offline rule-based assistant.
    return Response.json({ fallback: true });
  }

  const [weather, air, smog] = await Promise.allSettled([
    fetchWeatherData(),
    fetchAirQualityData(),
    fetchSmogForecast(),
  ]);

  const now = new Date().toLocaleString("ru-RU", { timeZone: "Asia/Almaty" });
  const lines: string[] = [`Текущее время в Алматы: ${now}.`];
  if (weather.status === "fulfilled") {
    const w = weather.value;
    lines.push(
      `Погода (реальные данные Open-Meteo): ${w.temperatureC}°C, ветер ${w.windSpeedMs} м/с, влажность ${w.humidity}%, код погоды WMO ${w.weatherCode}.`,
    );
  } else {
    lines.push("Погода: данные недоступны.");
  }
  if (air.status === "fulfilled") {
    const a = air.value;
    lines.push(`Качество воздуха по городу (реальные данные Open-Meteo): US AQI ${a.aqi}, PM2.5 ${a.pm25} мкг/м³, PM10 ${a.pm10} мкг/м³.`);
  } else {
    lines.push("Качество воздуха: данные недоступны.");
  }
  if (smog.status === "fulfilled" && smog.value.length > 0) {
    lines.push("Прогноз риска смога по районам (реальный прогноз Open-Meteo, расчёт CityPulse):");
    lines.push(summarizeSmogForecast(smog.value));
  } else {
    lines.push("Прогноз риска смога: недоступен.");
  }
  if (body.demoDistricts.length > 0) {
    lines.push(
      "ДЕМО-данные (симуляция, не реальные измерения) — загруженность дорог по районам, 0–100: " +
        body.demoDistricts.map((d) => `${d.name} ${Math.round(d.trafficLevel)}`).join(", "),
    );
  }
  if (body.selectedDistrictId && body.selectedDistrictId !== "all") {
    lines.push(`Пользователь сейчас смотрит район с id "${body.selectedDistrictId}".`);
  }

  const messages: ChatTurn[] = [
    ...body.history.slice(-10).map((m) => ({ role: m.role, content: m.text })),
    { role: "user", content: body.message },
  ];
  // The API requires the conversation to start with a user turn.
  while (messages.length > 0 && messages[0].role !== "user") messages.shift();

  try {
    const system = systemPrompt(body.locale, lines.join("\n"));
    const reply = geminiKey
      ? await askGemini(geminiKey, system, messages)
      : await askAnthropic(anthropicKey as string, system, messages);
    if (!reply) return Response.json({ fallback: true });
    return Response.json({ reply, source: "ai" });
  } catch (error) {
    console.error("CityPulse AI request failed", error instanceof Error ? error.message : error);
    return Response.json({ fallback: true });
  }
}
