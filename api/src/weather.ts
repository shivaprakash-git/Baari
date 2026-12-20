import { CONFIG } from './config.js';

export interface WeatherSnapshot {
  lowC: number;
  isColdNight: boolean;
  hourlyTemperaturesC: number[];
  fetchedAt: string;
}

export interface WeatherClient {
  getForecastLowC(lat: number, lon: number): Promise<WeatherSnapshot>;
}

/** Evaluates whether the measured/forecast temperature falls at or below COLD_THRESHOLD_C (8°C). */
export function isColdTemperature(temperatureC: number): boolean {
  return temperatureC <= CONFIG.COLD_THRESHOLD_C;
}

interface OpenMeteoResponse {
  hourly?: {
    temperature_2m?: unknown;
  };
}

/**
 * Verified Open-Meteo adapter (see docs/WEATHER.md).
 * Calls GET https://api.open-meteo.com/v1/forecast?latitude=...&longitude=...&hourly=temperature_2m&forecast_hours=14&timezone=Asia/Kolkata
 */
export function createOpenMeteoWeatherClient(
  fetchImpl: typeof fetch = fetch
): WeatherClient {
  return {
    async getForecastLowC(lat, lon) {
      const url = new URL('https://api.open-meteo.com/v1/forecast');
      url.searchParams.set('latitude', String(lat));
      url.searchParams.set('longitude', String(lon));
      url.searchParams.set('hourly', 'temperature_2m');
      url.searchParams.set('forecast_hours', '14');
      url.searchParams.set('timezone', 'Asia/Kolkata');

      const res = await fetchImpl(url.toString(), {
        method: 'GET',
        headers: { accept: 'application/json' },
      });
      if (!res.ok) {
        throw new Error(`Open-Meteo returned HTTP ${res.status}`);
      }
      const data = (await res.json()) as OpenMeteoResponse;
      const raw = data.hourly?.temperature_2m;
      if (!Array.isArray(raw) || raw.length === 0) {
        throw new Error('Open-Meteo response missing hourly.temperature_2m');
      }
      const temps = raw.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      if (temps.length === 0) {
        throw new Error('Open-Meteo hourly.temperature_2m contained no numeric values');
      }
      const lowC = Math.round(Math.min(...temps) * 10) / 10;
      return {
        lowC,
        isColdNight: isColdTemperature(lowC),
        hourlyTemperaturesC: temps,
        fetchedAt: new Date().toISOString(),
      };
    },
  };
}
