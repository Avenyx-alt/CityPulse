import type { Locale } from "@/types/city";

/** Marks values that come from simulated (demo) data, not from a real source. */
export function DemoBadge({ locale, className = "" }: { locale: Locale; className?: string }) {
  return (
    <span
      title={
        locale === "ru"
          ? "Демо-данные: симуляция, не реальные измерения"
          : "Demo data: simulated, not real measurements"
      }
      className={`ml-1.5 inline-block rounded border border-amber-400/30 bg-amber-400/10 px-1 py-px align-middle text-[9px] font-medium uppercase tracking-wide text-amber-200 ${className}`}
    >
      {locale === "ru" ? "демо" : "demo"}
    </span>
  );
}
