"use client";

import { Wind } from "lucide-react";
import type { DistrictSmogForecast, Locale, SmogHour, SmogLevel } from "@/types/city";

const levelStyle: Record<SmogLevel, { bar: string; text: string }> = {
  low: { bar: "bg-emerald-400", text: "text-emerald-300" },
  moderate: { bar: "bg-amber-300", text: "text-amber-200" },
  high: { bar: "bg-orange-500", text: "text-orange-300" },
  severe: { bar: "bg-red-500", text: "text-red-300" },
};

const levelLabel: Record<Locale, Record<SmogLevel, string>> = {
  ru: { low: "низкий", moderate: "умеренный", high: "высокий", severe: "очень высокий" },
  en: { low: "low", moderate: "moderate", high: "high", severe: "severe" },
};

function mainReason(h: SmogHour, locale: Locale): string {
  const ru = locale === "ru";
  if (h.factors.washout) return ru ? "осадки очищают воздух" : "precipitation cleans the air";
  const parts: [number, string][] = [
    [h.factors.pm * 0.5, ru ? `PM2.5 ${h.pm25 ?? "?"} мкг/м³` : `PM2.5 ${h.pm25 ?? "?"} µg/m³`],
    [h.factors.calm * 0.25, ru ? `слабый ветер ${h.windMs ?? "?"} м/с` : `weak wind ${h.windMs ?? "?"} m/s`],
    [
      h.factors.inversion * 0.25,
      ru ? `инверсия: слой ${h.mixingHeightM ?? "?"} м` : `inversion: ${h.mixingHeightM ?? "?"} m layer`,
    ],
  ];
  parts.sort((a, b) => b[0] - a[0]);
  return parts[0][1];
}

export function SmogRiskWidget({
  forecast,
  locale,
  selectedDistrictId,
}: {
  forecast?: DistrictSmogForecast[];
  locale: Locale;
  selectedDistrictId: string;
}) {
  const ru = locale === "ru";

  if (!forecast || forecast.length === 0) {
    return (
      <div className="rounded-2xl border border-white/10 bg-white/5 p-4 text-xs text-zinc-400 backdrop-blur-md">
        {ru ? "Прогноз смога временно недоступен." : "Smog forecast is temporarily unavailable."}
      </div>
    );
  }

  const sorted = [...forecast].sort((a, b) => b.current.score - a.current.score);
  const focus = forecast.find((d) => d.districtId === selectedDistrictId) ?? sorted[0];

  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-4 backdrop-blur-md">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h4 className="flex items-center gap-1.5 text-sm font-medium text-zinc-100">
          <Wind className="size-4 text-cyan-300" />
          {ru ? "Риск смога · 24 ч" : "Smog risk · 24h"}
        </h4>
        <span className="rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2 py-0.5 text-[10px] text-emerald-200">
          {ru ? "реальный прогноз" : "live forecast"}
        </span>
      </div>

      <div className="mb-3">
        <div className="mb-1 flex items-baseline justify-between text-xs">
          <span className="text-zinc-300">{focus.districtName}</span>
          <span className={levelStyle[focus.current.level].text}>
            {focus.current.score}/100 · {levelLabel[locale][focus.current.level]}
          </span>
        </div>
        <div className="flex h-10 items-end gap-[2px]" aria-label={ru ? "Риск по часам" : "Hourly risk"}>
          {focus.hours.map((h) => (
            <div
              key={h.time}
              className={`flex-1 rounded-sm ${levelStyle[h.level].bar} opacity-80`}
              style={{ height: `${Math.max(6, h.score)}%` }}
              title={`${String(h.localHour).padStart(2, "0")}:00 — ${h.score}/100`}
            />
          ))}
        </div>
        <p className="mt-1 text-[11px] text-zinc-400">
          {ru ? "Пик" : "Peak"}: {focus.peak.score}/100 {ru ? "в" : "at"}{" "}
          {String(focus.peak.localHour).padStart(2, "0")}:00 · {mainReason(focus.peak, locale)}
        </p>
      </div>

      <ul className="space-y-1.5">
        {sorted.map((d) => (
          <li key={d.districtId} className="flex items-center gap-2 text-[11px]">
            <span className="w-20 shrink-0 truncate text-zinc-300">{d.districtName}</span>
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
              <div
                className={`h-full ${levelStyle[d.current.level].bar}`}
                style={{ width: `${Math.max(3, d.current.score)}%` }}
              />
            </div>
            <span className={`w-8 text-right tabular-nums ${levelStyle[d.current.level].text}`}>
              {d.current.score}
            </span>
          </li>
        ))}
      </ul>

      <p className="mt-3 text-[10px] leading-snug text-zinc-500">
        {ru
          ? "Индекс = 50% прогноз PM2.5 + 25% штиль + 25% инверсия (низкий слой перемешивания); осадки снижают риск. PM2.5 откалиброван по районам (Almaty Air Initiative). Данные: Open-Meteo."
          : "Index = 50% forecast PM2.5 + 25% calm wind + 25% inversion (shallow mixing layer); precipitation lowers risk. PM2.5 calibrated per district (Almaty Air Initiative). Data: Open-Meteo."}
      </p>
    </div>
  );
}
