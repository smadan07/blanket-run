import { ScanCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, TABLES } from './db.mjs';
import { normalizeAreaName } from './validation.mjs';

async function scanAreaNames(tableName) {
  const names = [];
  let lastKey;
  do {
    const res = await ddb.send(
      new ScanCommand({
        TableName: tableName,
        ProjectionExpression: 'areaName',
        ExclusiveStartKey: lastKey
      })
    );
    for (const item of res.Items || []) {
      if (item.areaName) names.push(item.areaName);
    }
    lastKey = res.LastEvaluatedKey;
  } while (lastKey);
  return names;
}

export async function resolveCanonicalAreaName(rawArea) {
  const [pointAreas, shelterAreas] = await Promise.all([
    scanAreaNames(TABLES.POINTS),
    scanAreaNames(TABLES.SHELTERS)
  ]);
  const existingAreas = [...pointAreas, ...shelterAreas];
  return normalizeAreaName(rawArea, existingAreas);
}
