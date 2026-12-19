// Approximate neighbourhood centres for winter forecast lookup (no personal data).
export const AREA_COORDINATES = {
  'North Station': { lat: 28.66, lng: 77.22 },
  'Old Town': { lat: 28.65, lng: 77.24 },
  Riverside: { lat: 28.63, lng: 77.26 }
};

export function mapTempToColdBoost(minTempC) {
  if (typeof minTempC !== 'number' || !Number.isFinite(minTempC)) {
    return 1.0;
  }
  if (minTempC <= 4) return 1.5;
  if (minTempC <= 8) return 1.25;
  return 1.0;
}

export function parseOpenMeteoMinTemp(data) {
  const val = data?.daily?.temperature_2m_min?.[0];
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

export async function fetchAreaMinTemp(
  coords,
  { fetchImpl = fetch, timeoutMs = 4500 } = {}
) {
  if (!coords || typeof coords.lat !== 'number' || typeof coords.lng !== 'number') {
    return { ok: false, minTempC: null };
  }

  const url =
    `https://api.open-meteo.com/v1/forecast` +
    `?latitude=${encodeURIComponent(coords.lat)}` +
    `&longitude=${encodeURIComponent(coords.lng)}` +
    `&daily=temperature_2m_min` +
    `&timezone=${encodeURIComponent('Asia/Kolkata')}` +
    `&forecast_days=1`;

  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) {
      return { ok: false, minTempC: null };
    }
    const data = await res.json();
    const minTempC = parseOpenMeteoMinTemp(data);
    if (minTempC === null) {
      return { ok: false, minTempC: null };
    }
    return { ok: true, minTempC };
  } catch {
    return { ok: false, minTempC: null };
  }
}
