import { fetchAirQualityData } from "@/services/airQualityService";
import { fetchWeatherData } from "@/services/weatherService";
import { fetchSmogForecast } from "@/services/smogForecastService";
import { DashboardClient } from "@/components/dashboard-client";

export default async function Home() {
  const [weather, air, smog] = await Promise.allSettled([
    fetchWeatherData(),
    fetchAirQualityData(),
    fetchSmogForecast(),
  ]);
  return (
    <DashboardClient
      weather={weather.status === "fulfilled" ? weather.value : undefined}
      air={air.status === "fulfilled" ? air.value : undefined}
      smog={smog.status === "fulfilled" ? smog.value : undefined}
    />
  );
}
