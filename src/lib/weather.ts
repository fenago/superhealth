/**
 * Weather, air and official alerts for where you are. Only rough coordinates are sent (rounded to about 1 km),
 * never your name. Alerts: US National Weather Service (api.weather.gov). Heat and air: Open-Meteo.
 */
export type Alert = { event: string; headline: string; severity: string; instruction?: string; ends?: string };
export type Conditions = { tempF?: number; feelsF?: number; maxFeelsF?: number; humidity?: number; aqi?: number; pm25?: number };

const r2 = (n: number) => Math.round(n * 100) / 100;

export async function nwsAlerts(lat: number, lon: number): Promise<Alert[]> {
  const res = await fetch(`https://api.weather.gov/alerts/active?point=${r2(lat)},${r2(lon)}`, {
    headers: { Accept: 'application/geo+json', 'User-Agent': 'SuperHealth health app' },
  });
  if (!res.ok) return [];
  const j = await res.json();
  return (j.features ?? []).map((f: any) => ({
    event: f.properties.event,
    headline: f.properties.headline,
    severity: f.properties.severity,
    instruction: f.properties.instruction,
    ends: f.properties.ends ?? f.properties.expires,
  }));
}

export async function conditions(lat: number, lon: number): Promise<Conditions> {
  const [w, a] = await Promise.all([
    fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${r2(lat)}&longitude=${r2(lon)}&current=temperature_2m,apparent_temperature,relative_humidity_2m&daily=apparent_temperature_max&temperature_unit=fahrenheit&timezone=auto&forecast_days=1`,
    )
      .then((x) => x.json())
      .catch(() => null),
    fetch(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${r2(lat)}&longitude=${r2(lon)}&current=us_aqi,pm2_5`)
      .then((x) => x.json())
      .catch(() => null),
  ]);
  return {
    tempF: w?.current?.temperature_2m,
    feelsF: w?.current?.apparent_temperature,
    humidity: w?.current?.relative_humidity_2m,
    maxFeelsF: w?.daily?.apparent_temperature_max?.[0],
    aqi: a?.current?.us_aqi,
    pm25: a?.current?.pm2_5,
  };
}

export function aqiBand(aqi: number) {
  if (aqi <= 50) return { label: 'Good', level: 0 };
  if (aqi <= 100) return { label: 'Moderate', level: 1 };
  if (aqi <= 150) return { label: 'Unhealthy for sensitive groups', level: 2 };
  if (aqi <= 200) return { label: 'Unhealthy', level: 3 };
  return { label: aqi <= 300 ? 'Very unhealthy' : 'Hazardous', level: 4 };
}

export function heatBand(feelsF: number) {
  if (feelsF >= 125) return { label: 'Extreme danger', level: 4 };
  if (feelsF >= 103) return { label: 'Danger', level: 3 };
  if (feelsF >= 90) return { label: 'Extreme caution', level: 2 };
  if (feelsF >= 80) return { label: 'Caution', level: 1 };
  return { label: 'OK', level: 0 };
}
