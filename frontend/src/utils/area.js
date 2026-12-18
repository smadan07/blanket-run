export function cleanAreaText(raw) {
  return typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';
}

export function normalizeAreaName(raw, existingAreas = []) {
  const cleaned = cleanAreaText(raw);
  if (!cleaned) return '';

  const target = cleaned.toLowerCase();
  const match = existingAreas.find(
    (area) => cleanAreaText(area).toLowerCase() === target
  );
  return match ? cleanAreaText(match) : cleaned;
}
