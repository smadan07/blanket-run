import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, TABLES } from '../lib/db.mjs';
import {
  AREA_COORDINATES,
  fetchAreaMinTemp,
  mapTempToColdBoost
} from '../lib/weather.mjs';

export async function syncAllAreaWeather({
  fetchImpl = fetch,
  putWeather,
  coordinates = AREA_COORDINATES,
  timeoutMs = 4500
} = {}) {
  const writeItem =
    putWeather ||
    ((item) =>
      ddb.send(
        new PutCommand({
          TableName: TABLES.WEATHER,
          Item: item
        })
      ));

  const now = new Date().toISOString();
  const entries = Object.entries(coordinates);
  let updatedCount = 0;
  let keptPreviousCount = 0;

  for (const [areaName, coords] of entries) {
    const result = await fetchAreaMinTemp(coords, { fetchImpl, timeoutMs });
    if (!result.ok) {
      // On any Open-Meteo error or timeout, keep the previous DynamoDB value.
      keptPreviousCount += 1;
      continue;
    }

    const multiplier = mapTempToColdBoost(result.minTempC);
    await writeItem({
      areaName,
      minTempC: result.minTempC,
      multiplier,
      simulated: false,
      updatedAt: now
    });
    updatedCount += 1;
  }

  return { checkedAt: now, updatedCount, keptPreviousCount };
}

export async function handler() {
  const summary = await syncAllAreaWeather();
  console.log(JSON.stringify({ route: 'sync-weather', ...summary }));
  return summary;
}
