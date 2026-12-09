import { z } from "zod";
import type { DistrictSmogForecast, SmogFactors, SmogHour, SmogLevel } from "@/types/city";

/**
 * Smog risk forecast for Almaty districts, built on REAL Open-Meteo forecasts.
 *
 * Almaty smog is driven less by "how much is emitted" and more by "can the air
 * leave the valley": calm wind + a shallow mixing layer (temperature inversion
 * under the mountains) + no precipitation trap PM2.5 near the ground.
 * The index combines the forecast PM2.5 with these meteorological factors.
 * It is a transparent, explainable formula — every score can be decomposed
 * into its factors, which the UI and the AI assistant show to the user.
 */

// District centroids computed from public/data/almaty-districts.geojson (OSM).
export const DISTRICT_CENTROIDS: { id: string; name: string; lat: number; lng: number }[] = [
  { id: "almaly", name: "Алмалы", lat: 43.252, lng: 76.907 },
  { id: "bostandyk", name: "Бостандық", lat: 43.183, lng: 76.918 },
  { id: "medeu", name: "Медеу", lat: 43.228, lng: 77.008 },
  { id: "auezov", name: "Әуезов", lat: 43.222, lng: 76.856 },
  { id: "alatau", name: "Алатау", lat: 43.316, lng: 76.853 },
  { id: "zhetysu", name: "Жетісу", lat: 43.313, lng: 76.936 },
  { id: "turksib", name: "Түрксіб", lat: 43.352, lng: 76.975 },
  { id: "nauryzbay", name: "Наурызбай", lat: 43.183, lng: 76.822 },
];

const HOURS_AHEAD = 24;

/**
 * District calibration. Open-Meteo (CAMS) air-quality models have a ~10 km grid,
 * so neighbouring districts get almost the same PM2.5. Ground sensors show a
 * strong gradient: the lower (northern) districts breathe much dirtier air than
 * those at the foot of the mountains. We scale the modelled PM2.5 by each
 * district's measured annual mean PM2.5 relative to the city mean.
 * Source: Almaty Air Initiative, annual mean PM2.5 by district (µg/m³), via
 * Kazinform (inform.kz) — city mean 31.2 µg/m³.
 */
const CITY_MEAN_PM25 = 31.2;
export const DISTRICT_PM25_ANNUAL: Record<string, number> = {
  turksib: 46.8,
  zhetysu: 37.9,
  alatau: 37.7,
  almaly: 30.9,
  nauryzbay: 27.1,
  auezov: 25.8,
  medeu: 25.8,
  bostandyk: 22.1,
};
export function districtFactor(districtId: string): number {
  const annual = DISTRICT_PM25_ANNUAL[districtId];
  return annual ? annual / CITY_MEAN_PM25 : 1;
}

const nullableNums = z.array(z.number().nullable());

const weatherSchema = z.object({
  utc_offset_seconds: z.number().optional(),
  hourly: z.object({
    time: z.array(z.number()),
    wind_speed_10m: nullableNums,
    boundary_layer_height: nullableNums.optional(),
    precipitation: nullableNums,
  }),
});

const airSchema = z.object({
  hourly: z.object({
    time: z.array(z.number()),
    pm2_5: nullableNums,
  }),
});

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/** Pure scoring function: 0–100, plus the factor breakdown (each 0–1). */
export function scoreSmogHour(input: {
  pm25: number | null;
  windMs: number | null;
  mixingHeightM: number | null;
  precipitationMm: number | null;
}): { score: number; factors: SmogFactors } {
  // PM2.5: 0 at 5 µg/m³, 1 at 75 µg/m³ (WHO 24h guideline is 15).
  const pm = input.pm25 == null ? 0.3 : clamp01((input.pm25 - 5) / 70);
  // Calm air: 1 at ≤0.5 m/s, 0 at ≥4 m/s.
  const calm = input.windMs == null ? 0.5 : clamp01((4 - input.windMs) / 3.5);
  // Inversion / shallow mixing layer: 1 at ≤150 m, 0 at ≥1200 m.
  const inversion =
    input.mixingHeightM == null ? 0.5 : clamp01((1200 - input.mixingHeightM) / 1050);
  // Precipitation washes particles out.
  const washout = input.precipitationMm != null && input.precipitationMm >= 0.3 ? 1 : 0;

  const raw = 0.5 * pm + 0.25 * calm + 0.25 * inversion;
  const score = Math.round(100 * raw * (washout ? 0.6 : 1));
  return { score, factors: { pm, calm, inversion, washout } };
}

export function levelFromScore(score: number): SmogLevel {
  if (score >= 70) return "severe";
  if (score >= 50) return "high";
  if (score >= 30) return "moderate";
  return "low";
}

function asArray<T>(json: unknown): T[] {
  return (Array.isArray(json) ? json : [json]) as T[];
}

export async function fetchSmogForecast(): Promise<DistrictSmogForecast[]> {
  const lats = DISTRICT_CENTROIDS.map((d) => d.lat).join(",");
  const lngs = DISTRICT_CENTROIDS.map((d) => d.lng).join(",");

  const weatherUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lngs}` +
    "&hourly=wind_speed_10m,boundary_layer_height,precipitation" +
    "&wind_speed_unit=ms&forecast_days=2&timeformat=unixtime&timezone=Asia%2FAlmaty";
  const airUrl =
    `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lats}&longitude=${lngs}` +
    "&hourly=pm2_5&forecast_days=2&timeformat=unixtime&timezone=Asia%2FAlmaty";

  const [wRes, aRes] = await Promise.all([
    fetch(weatherUrl, { next: { revalidate: 1800 } }),
    fetch(airUrl, { next: { revalidate: 1800 } }),
  ]);
  if (!wRes.ok || !aRes.ok) {
    throw new Error("Failed to fetch smog forecast inputs");
  }
  const weatherList = asArray<unknown>(await wRes.json()).map((x) => weatherSchema.parse(x));
  const airList = asArray<unknown>(await aRes.json()).map((x) => airSchema.parse(x));

  const nowSec = Math.floor(Date.now() / 1000);

  return DISTRICT_CENTROIDS.map((district, i) => {
    const w = weatherList[i] ?? weatherList[0];
    const a = airList[i] ?? airList[0];
    const offset = w.utc_offset_seconds ?? 5 * 3600;

    // Index of the current hour in the hourly arrays.
    let start = w.hourly.time.findIndex((t) => t + 3600 > nowSec);
    if (start < 0) start = 0;

    const airIndexByTime = new Map(a.hourly.time.map((t, idx) => [t, idx]));

    const hours: SmogHour[] = [];
    for (let k = start; k < Math.min(start + HOURS_AHEAD, w.hourly.time.length); k++) {
      const time = w.hourly.time[k];
      const ai = airIndexByTime.get(time);
      const rawPm = ai == null ? null : a.hourly.pm2_5[ai];
      const pm25 = rawPm == null ? null : rawPm * districtFactor(district.id);
      const windMs = w.hourly.wind_speed_10m[k];
      const mixingHeightM = w.hourly.boundary_layer_height?.[k] ?? null;
      const precipitationMm = w.hourly.precipitation[k];
      const { score, factors } = scoreSmogHour({ pm25, windMs, mixingHeightM, precipitationMm });
      const localHour = new Date((time + offset) * 1000).getUTCHours();
      hours.push({
        time: time * 1000,
        localHour,
        score,
        level: levelFromScore(score),
        pm25: pm25 == null ? null : Math.round(pm25 * 10) / 10,
        windMs: windMs == null ? null : Math.round(windMs * 10) / 10,
        mixingHeightM: mixingHeightM == null ? null : Math.round(mixingHeightM),
        precipitationMm,
        factors,
      });
    }

    const current = hours[0];
    const peak = hours.reduce((best, h) => (h.score > best.score ? h : best), current);

    return {
      districtId: district.id,
      districtName: district.name,
      current,
      peak,
      hours,
    };
  }).filter((d) => d.current != null);
}

/** Short, model-friendly text summary of the forecast (used by the AI assistant). */
export function summarizeSmogForecast(forecast: DistrictSmogForecast[]): string {
  return forecast
    .map((d) => {
      const c = d.current;
      return (
        `${d.districtName}: сейчас ${c.score}/100 (${c.level}; PM2.5 ${c.pm25 ?? "?"} мкг/м³, ` +
        `ветер ${c.windMs ?? "?"} м/с, слой перемешивания ${c.mixingHeightM ?? "?"} м, ` +
        `осадки ${c.precipitationMm ?? 0} мм); пик за 24 ч — ${d.peak.score}/100 в ${String(d.peak.localHour).padStart(2, "0")}:00`
      );
    })
    .join("\n");
}

/** Compact hourly profile per district for the AI: "21:00 76, 22:00 74, ..." */
export function hourlyProfiles(forecast: DistrictSmogForecast[]): string {
  return forecast
    .map(
      (d) =>
        `${d.districtId} (${d.districtName}): ` +
        d.hours.map((h) => `${String(h.localHour).padStart(2, "0")}:00 ${h.score}`).join(", "),
    )
    .join("\n");
}
