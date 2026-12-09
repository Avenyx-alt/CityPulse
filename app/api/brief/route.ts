import { z } from "zod";
import { fetchAirQualityData } from "@/services/airQualityService";
import { fetchWeatherData } from "@/services/weatherService";
import {
  fetchSmogForecast,
  hourlyProfiles,
  summarizeSmogForecast,
} from "@/services/smogForecastService";
import { askLLM, extractJson, hasLLM } from "@/services/llmService";
import type { AiBrief } from "@/types/city";

/**
 * AI daily brief: the LLM reads the real 24h smog forecast for every district
 * and writes, per district, a plain-language summary, the best window to air
 * the apartment and advice for sensitive groups. Output is strict JSON that we
 * validate (zod) before showing it; cached for 30 minutes per language.
 */

const briefSchema = z.object({
  headline: z.string().min(1).max(400),
  districts: z
    .array(
      z.object({
        districtId: z.string(),
        summary: z.string().max(400),
        bestVentilation: z.string().max(120),
        advice: z.string().max(400),
      }),
    )
    .min(1),
});

export const maxDuration = 180;

const CACHE_MS = 30 * 60_000;
const cache = new Map<string, { at: number; brief: AiBrief }>();
const inflight = new Map<string, Promise<AiBrief>>();
const failedAt = new Map<string, number>(); // back off 2 min after a failure

// Successful briefs are cached on Vercel's CDN, so visitors get them instantly
// and a fresh one is generated in the background (stale-while-revalidate).
const CDN_CACHE = {
  "Cache-Control": "public, s-maxage=1800, stale-while-revalidate=3600",
};
const NO_STORE = { "Cache-Control": "no-store" };

async function generateBrief(locale: "ru" | "en"): Promise<AiBrief> {
  const [weather, air, smog] = await Promise.all([
    fetchWeatherData(),
    fetchAirQualityData(),
    fetchSmogForecast(),
  ]);
  const lang = locale === "ru" ? "русском" : "английском";
  const ids = smog.map((d) => d.districtId).join(", ");

  const system = [
    "Ты — CityPulse AI, аналитик качества воздуха Алматы. Пиши кратко.",
    `Напиши краткую ИИ-сводку на ${lang} языке по реальным данным ниже.`,
    "Правила: используй только переданные цифры, ничего не выдумывай; без медицинских диагнозов — только общие рекомендации;",
    "лучшее время для проветривания выбирай по часам с наименьшим индексом риска в ближайшие 24 часа и указывай интервал (например «14:00–16:00»);",
    "объясняй причины через факторы: PM2.5, штиль, инверсия (низкий слой перемешивания), осадки.",
    "Верни ТОЛЬКО JSON без пояснений по схеме:",
    '{"headline": "1–2 предложения о ситуации в городе", "districts": [{"districtId": "<id>", "summary": "1–2 предложения", "bestVentilation": "интервал времени", "advice": "1 предложение для детей, пожилых и людей с астмой"}]}',
    `districtId строго из списка: ${ids}. Включи все районы.`,
  ].join("\n");

  const data = [
    `Время в Алматы: ${new Date().toLocaleString("ru-RU", { timeZone: "Asia/Almaty" })}.`,
    `Погода: ${weather.temperatureC}°C, ветер ${weather.windSpeedMs} м/с, влажность ${weather.humidity}%.`,
    `Воздух по городу: US AQI ${air.aqi}, PM2.5 ${air.pm25} мкг/м³, PM10 ${air.pm10} мкг/м³.`,
    "Текущее состояние и пик по районам:",
    summarizeSmogForecast(smog),
    "Почасовой индекс риска смога (0–100) на 24 часа:",
    hourlyProfiles(smog),
  ].join("\n");

  const reply = await askLLM(system, [{ role: "user", content: data }], {
    json: true,
    maxTokens: 8192,
    timeoutMs: 55_000,
    lowThinking: true,
  });
  const parsed = briefSchema.parse(extractJson(reply));
  const known = new Map(smog.map((d) => [d.districtId, d.districtName]));
  return {
    generatedAt: Date.now(),
    headline: parsed.headline,
    districts: parsed.districts
      .filter((d) => known.has(d.districtId))
      .map((d) => ({
        ...d,
        districtName: known.get(d.districtId) ?? d.districtId,
      })),
  };
}

export async function GET(request: Request) {
  const locale =
    new URL(request.url).searchParams.get("locale") === "en" ? "en" : "ru";
  if (!hasLLM()) return Response.json({ available: false });

  const hit = cache.get(locale);
  if (hit && Date.now() - hit.at < CACHE_MS) {
    return Response.json(
      { available: true, brief: hit.brief },
      { headers: CDN_CACHE },
    );
  }

  const debug = new URL(request.url).searchParams.get("debug") === "1";
  if (!debug && Date.now() - (failedAt.get(locale) ?? 0) < 2 * 60_000) {
    return Response.json(
      { available: false, error: "ai_unavailable" },
      { headers: NO_STORE },
    );
  }

  try {
    let job = inflight.get(locale);
    if (!job) {
      job = generateBrief(locale).finally(() => inflight.delete(locale));
      inflight.set(locale, job);
    }
    const brief = await job;
    cache.set(locale, { at: Date.now(), brief });
    return Response.json(
      { available: true, brief },
      { headers: debug ? NO_STORE : CDN_CACHE },
    );
  } catch (error) {
    failedAt.set(locale, Date.now());
    console.error(
      "CityPulse AI brief failed",
      error instanceof Error ? error.message.slice(0, 300) : error,
    );
    if (hit)
      return Response.json(
        { available: true, brief: hit.brief, stale: true },
        { headers: NO_STORE },
      );
    return Response.json(
      {
        available: false,
        error: "ai_unavailable",
        ...(debug && error instanceof Error
          ? { detail: error.message.slice(0, 900) }
          : {}),
      },
      { headers: NO_STORE },
    );
  }
}
