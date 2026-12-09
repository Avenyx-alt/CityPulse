export type Locale = "ru" | "en";
export type MapLayerMode = "smog" | "traffic" | "pollution" | "seismic";

export interface CityKpi {
  avgTraffic: number;
  avgCo2: number;
  alertsCount: number;
  cityActivityIndex: number;
}

export type AlertSeverity = "low" | "medium" | "high";

export interface AlertItem {
  id: string;
  districtId: string;
  title: string;
  description: string;
  severity: AlertSeverity;
  timestamp: string;
}

export interface InsightItem {
  id: string;
  districtId: string;
  text: string;
}

export interface RecommendationItem {
  id: string;
  districtId: string;
  text: string;
}

export interface AirQualityData {
  co2: number;
  pm25: number;
  pm10: number;
  aqi: number;
  trend: "up" | "down";
}

export interface WeatherData {
  temperatureC: number;
  windSpeedMs: number;
  humidity: number;
  weatherCode: number;
}

export interface SeismicData {
  id: string;
  intensity: number;
  locationName: string;
  lat: number;
  lng: number;
  timestamp: string;
}

export interface MapPoint {
  id: string;
  districtId: string;
  name: string;
  type: "camera" | "sensor";
  description?: string;
  lat: number;
  lng: number;
  trafficLevel: number;
  air: AirQualityData;
  cameraPreviewUrl: string;
  cameraVideoUrl?: string;
}

export interface TrafficRoute {
  id: string;
  name: string;
  coordinates: [number, number][]; // [lng, lat]
  trafficLevel: number;
}

export interface DistrictData {
  id: string;
  name: string;
  center: { lat: number; lng: number };
  trafficLevel: number;
  air: AirQualityData;
  points: MapPoint[];
}

export type SmogLevel = "low" | "moderate" | "high" | "severe";

/** Each factor is normalized to 0–1 (1 = worst for air). */
export interface SmogFactors {
  pm: number;
  calm: number;
  inversion: number;
  washout: number;
}

export interface SmogHour {
  time: number; // epoch ms
  localHour: number;
  score: number; // 0–100
  level: SmogLevel;
  pm25: number | null;
  windMs: number | null;
  mixingHeightM: number | null;
  precipitationMm: number | null;
  factors: SmogFactors;
}

export interface DistrictSmogForecast {
  districtId: string;
  districtName: string;
  current: SmogHour;
  peak: SmogHour;
  hours: SmogHour[];
}

export interface AiBriefDistrict {
  districtId: string;
  districtName: string;
  summary: string;
  bestVentilation: string;
  advice: string;
}

export interface AiBrief {
  generatedAt: number;
  headline: string;
  districts: AiBriefDistrict[];
}
