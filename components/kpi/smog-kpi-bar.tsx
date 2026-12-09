"use client";

import { AlertTriangle, Clock3, Gauge, Wind } from "lucide-react";
import type { AirQualityData, DistrictSmogForecast, Locale, SmogLevel, WeatherData } from "@/types/city";

const WHO_PM25_ANNUAL = 5; // µg/m³, WHO 2021 annual guideline

const levelText: Record<Locale, Record<SmogLevel, string>> = {
  ru: { low: "низкий", moderate: "умеренный", high: "высокий", severe: "очень высокий" },
  en: { low: "low", moderate: "moderate", high: "high", severe: "severe" },
};

const levelTone: Record<SmogLevel, string> = {
  low: "from-emerald-500/25 to-emerald-500/5 border-emerald-400/30 text-emerald-200",
  moderate: "from-amber-400/25 to-amber-400/5 border-amber-300/30 text-amber-100",
  high: "from-orange-500/30 to-orange-500/5 border-orange-400/35 text-orange-100",
  severe: "from-red-500/35 to-red-500/5 border-red-400/40 text-red-100",
};

function levelOf(score: number): SmogLevel {
  if (score >= 70) return "severe";
  if (score >= 50) return "high";
  if (score >= 30) return "moderate";
  return "low";
}

/** City-wide best hour to air out: lowest average risk across districts in the next 24h. */
function bestHour(forecast: DistrictSmogForecast[]): { hour: number; score: number } | null {
  const len = Math.min(...forecast.map((d) => d.hours.length));
  if (!Number.isFinite(len) || len === 0) return null;
  let best = { idx: 0, avg: Infinity };
  for (let i = 0; i < len; i++) {
    const avg = forecast.reduce((sum, d) => sum + d.hours[i].score, 0) / forecast.length;
    if (avg < best.avg) best = { idx: i, avg };
  }
  return { hour: forecast[0].hours[best.idx].localHour, score: Math.round(best.avg) };
}

/** Top bar: the four numbers a resident needs, all from REAL data. */
export function SmogKpiBar({
  smog,
  air,
  weather,
  locale,
}: {
  smog?: DistrictSmogForecast[];
  air: AirQualityData;
  weather: WeatherData;
  locale: Locale;
}) {
  const ru = locale === "ru";
  const worst = smog && smog.length > 0 ? [...smog].sort((a, b) => b.current.score - a.current.score)[0] : null;
  const avg = smog && smog.length > 0 ? Math.round(smog.reduce((s, d) => s + d.current.score, 0) / smog.length) : null;
  const level = avg != null ? levelOf(avg) : "moderate";
  const best = smog && smog.length > 0 ? bestHour(smog) : null;
  const whoTimes = air.pm25 / WHO_PM25_ANNUAL;

  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <div className={`rounded-2xl border bg-gradient-to-br p-4 backdrop-blur-md ${levelTone[level]}`}>
        <p className="flex items-center gap-1.5 text-xs opacity-80">
          <AlertTriangle className="size-3.5" />
          {ru ? "Риск смога в городе" : "City smog risk"}
        </p>
        <p className="mt-1 text-3xl font-bold leading-none text-white tabular-nums">
          {avg ?? "—"}
          <span className="ml-1 text-sm font-medium opacity-70">/100</span>
        </p>
        <p className="mt-1 text-xs font-medium">
          {levelText[locale][level]}
          {worst ? ` · ${ru ? "хуже всего" : "worst"}: ${worst.districtName} ${worst.current.score}` : ""}
        </p>
      </div>

      <div className="rounded-2xl border border-white/10 bg-white/5 p-4 backdrop-blur-md">
        <p className="flex items-center gap-1.5 text-xs text-zinc-400">
          <Gauge className="size-3.5" />
          {ru ? "PM2.5 сейчас" : "PM2.5 now"}
        </p>
        <p className="mt-1 text-3xl font-bold leading-none text-white tabular-nums">
          {air.pm25}
          <span className="ml-1 text-sm font-medium text-zinc-400">{ru ? "мкг/м³" : "µg/m³"}</span>
        </p>
        <p className="mt-1 text-xs text-zinc-300">
          {ru ? `в ${whoTimes.toFixed(1)} раза выше нормы ВОЗ` : `${whoTimes.toFixed(1)}× WHO guideline`} · AQI {air.aqi}
        </p>
      </div>

      <div className="rounded-2xl border border-cyan-400/25 bg-gradient-to-br from-cyan-500/20 to-cyan-500/5 p-4 backdrop-blur-md">
        <p className="flex items-center gap-1.5 text-xs text-cyan-100/80">
          <Clock3 className="size-3.5" />
          {ru ? "Лучше проветрить" : "Best time to air out"}
        </p>
        <p className="mt-1 text-3xl font-bold leading-none text-white tabular-nums">
          {best ? `${String(best.hour).padStart(2, "0")}:00` : "—"}
        </p>
        <p className="mt-1 text-xs text-cyan-100/80">
          {best ? (ru ? `минимальный риск за сутки: ${best.score}/100` : `lowest risk in 24h: ${best.score}/100`) : ""}
        </p>
      </div>

      <div className="rounded-2xl border border-white/10 bg-white/5 p-4 backdrop-blur-md">
        <p className="flex items-center gap-1.5 text-xs text-zinc-400">
          <Wind className="size-3.5" />
          {ru ? "Ветер и погода" : "Wind & weather"}
        </p>
        <p className="mt-1 text-3xl font-bold leading-none text-white tabular-nums">
          {weather.windSpeedMs}
          <span className="ml-1 text-sm font-medium text-zinc-400">{ru ? "м/с" : "m/s"}</span>
        </p>
        <p className="mt-1 text-xs text-zinc-300">
          {weather.temperatureC}°C ·{" "}
          {weather.windSpeedMs < 1.5
            ? ru
              ? "штиль — смог не уходит"
              : "calm — smog stays"
            : ru
              ? "ветер разгоняет смог"
              : "wind disperses smog"}
        </p>
      </div>
    </div>
  );
}
