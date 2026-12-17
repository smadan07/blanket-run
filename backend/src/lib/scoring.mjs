export const URGENCY_WEIGHTS = {
  High: 3,
  Medium: 2,
  Low: 1
};

export function normalizeUrgency(raw) {
  if (raw === 'High' || raw === 'Medium' || raw === 'Low') return raw;
  const text = String(raw || '').toLowerCase();
  if (text.startsWith('high')) return 'High';
  if (text.startsWith('low')) return 'Low';
  return 'Medium';
}

// Simple, explainable rule:
// score = deliverable items in the same area * urgency weight (High=3, Medium=2, Low=1).
export function pickMostUrgentRun(points, shelters) {
  let best = null;

  for (const shelter of shelters) {
    const urgency = normalizeUrgency(shelter.urgency);
    const weight = URGENCY_WEIGHTS[urgency];

    for (const point of points) {
      if (point.areaName !== shelter.areaName) continue;

      const matchBlankets = Math.min(point.blanketsAvailable || 0, shelter.blanketsNeeded || 0);
      const matchJackets = Math.min(point.jacketsAvailable || 0, shelter.jacketsNeeded || 0);
      const matchedItems = matchBlankets + matchJackets;

      if (matchedItems <= 0) continue;

      const score = matchedItems * weight;
      const candidate = {
        pointId: point.pointId,
        pointName: point.name,
        shelterId: shelter.shelterId,
        shelterName: shelter.name,
        areaName: point.areaName,
        urgency,
        urgencyWeight: weight,
        matchBlankets,
        matchJackets,
        matchedItems,
        score,
        reason: `${matchedItems} needed items available in ${point.areaName} × ${weight} (${urgency} urgency)`
      };

      if (
        !best ||
        candidate.score > best.score ||
        (candidate.score === best.score && candidate.urgencyWeight > best.urgencyWeight) ||
        (candidate.score === best.score &&
          candidate.urgencyWeight === best.urgencyWeight &&
          candidate.matchedItems > best.matchedItems)
      ) {
        best = candidate;
      }
    }
  }

  return best;
}
