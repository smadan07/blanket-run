import { ScanCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, TABLES, toPublicClaim } from '../lib/db.mjs';
import { json } from '../lib/http.mjs';
import { pickMostUrgentRun } from '../lib/scoring.mjs';

async function scanAll(tableName, projection) {
  const items = [];
  let lastKey;
  do {
    const res = await ddb.send(
      new ScanCommand({
        TableName: tableName,
        ExclusiveStartKey: lastKey,
        ...(projection || {})
      })
    );
    if (res.Items) {
      items.push(...res.Items);
    }
    lastKey = res.LastEvaluatedKey;
  } while (lastKey);
  return items;
}

export function buildBoardPayload({ points, shelters, rawClaims, areaFilter = '' }) {
  const areaSet = new Set([
    ...points.map((p) => p.areaName),
    ...shelters.map((s) => s.areaName)
  ]);
  const areas = Array.from(areaSet).sort();

  const byArea = (item) => !areaFilter || item.areaName === areaFilter;

  // City-wide warmth impact totals always reflect real delivered & active data.
  const blanketsDelivered = shelters.reduce(
    (sum, s) => sum + (s.blanketsDelivered || 0),
    0
  );
  const jacketsDelivered = shelters.reduce(
    (sum, s) => sum + (s.jacketsDelivered || 0),
    0
  );
  const activePickups = rawClaims.filter(
    (c) => c.status === 'CLAIMED' || c.status === 'COLLECTED'
  ).length;

  const claims = rawClaims
    .map(toPublicClaim)
    .filter(byArea)
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

  const filteredPoints = points.filter(byArea).sort((a, b) => a.name.localeCompare(b.name));
  const filteredShelters = shelters.filter(byArea).sort((a, b) => a.name.localeCompare(b.name));
  const mostUrgentRun = pickMostUrgentRun(filteredPoints, filteredShelters);

  return {
    areas,
    points: filteredPoints,
    shelters: filteredShelters,
    claims,
    mostUrgentRun,
    impact: {
      blanketsDelivered,
      jacketsDelivered,
      activePickups
    }
  };
}

export async function handler(event) {
  try {
    const areaFilter = event?.queryStringParameters?.area?.trim() || '';

    const [points, shelters, rawClaims] = await Promise.all([
      scanAll(TABLES.POINTS),
      scanAll(TABLES.SHELTERS),
      scanAll(TABLES.CLAIMS, {
        ProjectionExpression:
          'claimId, pointId, pointName, shelterId, shelterName, areaName, volunteerName, blankets, jackets, hasProof, #status, createdAt, updatedAt, expiresAt',
        ExpressionAttributeNames: { '#status': 'status' }
      })
    ]);

    return json(200, buildBoardPayload({ points, shelters, rawClaims, areaFilter }));
  } catch (err) {
    console.error('Board error:', err);
    return json(500, { message: 'Could not load the Blanket Run board.' });
  }
}
