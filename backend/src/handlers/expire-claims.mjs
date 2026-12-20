import { ScanCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, TABLES } from '../lib/db.mjs';
import { sendAlertOnce } from '../lib/telegram.mjs';

const TWO_HOURS_MS = 2 * 60 * 60 * 1000;
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

export function buildExpiredClaimAlertText(claim) {
  const from = claim.pointName || claim.pointId;
  const to = claim.shelterName || claim.shelterId;
  const area = claim.areaName || 'area';
  return `Claim expired: ${claim.blankets} blankets, ${claim.jackets} jackets released back to stock (${from} -> ${to}, ${area}).`;
}

async function findExpiredClaimedItems(nowIso) {
  const cutoffIso = new Date(Date.parse(nowIso) - TWO_HOURS_MS).toISOString();
  const expired = [];
  let lastKey;

  do {
    const res = await ddb.send(
      new ScanCommand({
        TableName: TABLES.CLAIMS,
        ExclusiveStartKey: lastKey,
        FilterExpression:
          '#status = :claimed AND ((attribute_exists(expiresAt) AND expiresAt <= :now) OR (attribute_not_exists(expiresAt) AND createdAt <= :cutoff))',
        ProjectionExpression:
          'claimId, pointId, pointName, shelterId, shelterName, areaName, blankets, jackets, expiresAt, createdAt',
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: {
          ':claimed': 'CLAIMED',
          ':now': nowIso,
          ':cutoff': cutoffIso
        }
      })
    );
    if (res.Items) {
      expired.push(...res.Items);
    }
    lastKey = res.LastEvaluatedKey;
  } while (lastKey);

  return expired;
}

async function expireSingleClaim(claim, nowIso) {
  const condition = claim.expiresAt
    ? 'attribute_exists(claimId) AND #status = :claimed AND expiresAt <= :now'
    : 'attribute_exists(claimId) AND #status = :claimed';

  const exprValues = { ':claimed': 'CLAIMED', ':expired': 'EXPIRED', ':now': nowIso };

  await ddb.send(
    new TransactWriteCommand({
      TransactItems: [
        {
          Update: {
            TableName: TABLES.CLAIMS,
            Key: { claimId: claim.claimId },
            UpdateExpression: 'SET #status = :expired, updatedAt = :now',
            ConditionExpression: condition,
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: exprValues
          }
        },
        {
          Update: {
            TableName: TABLES.POINTS,
            Key: { pointId: claim.pointId },
            UpdateExpression:
              'SET blanketsAvailable = blanketsAvailable + :b, jacketsAvailable = jacketsAvailable + :j, updatedAt = :now',
            ConditionExpression: 'attribute_exists(pointId)',
            ExpressionAttributeValues: {
              ':b': claim.blankets,
              ':j': claim.jackets,
              ':now': nowIso
            }
          }
        },
        {
          Update: {
            TableName: TABLES.SHELTERS,
            Key: { shelterId: claim.shelterId },
            UpdateExpression:
              'SET blanketsNeeded = blanketsNeeded + :b, jacketsNeeded = jacketsNeeded + :j, updatedAt = :now',
            ConditionExpression: 'attribute_exists(shelterId)',
            ExpressionAttributeValues: {
              ':b': claim.blankets,
              ':j': claim.jackets,
              ':now': nowIso
            }
          }
        }
      ]
    })
  );
}

async function defaultScanShelters() {
  const shelters = [];
  let lastKey;
  do {
    const res = await ddb.send(
      new ScanCommand({
        TableName: TABLES.SHELTERS,
        ExclusiveStartKey: lastKey,
        ProjectionExpression: 'shelterId, lastConfirmedAt, updatedAt, unverified'
      })
    );
    if (res.Items) shelters.push(...res.Items);
    lastKey = res.LastEvaluatedKey;
  } while (lastKey);
  return shelters;
}

export async function markStaleShelterNeeds({
  nowIso = new Date().toISOString(),
  maxAgeMs = TWENTY_FOUR_HOURS_MS,
  scanShelters = defaultScanShelters,
  sendUpdate = (input) => ddb.send(new UpdateCommand(input))
} = {}) {
  const cutoffIso = new Date(Date.parse(nowIso) - maxAgeMs).toISOString();
  const shelters = await scanShelters();

  let backfilledCount = 0;
  let markedUnverifiedCount = 0;
  let skippedCount = 0;

  for (const shelter of shelters) {
    let confirmedAt = shelter.lastConfirmedAt;

    // Safely backfill legacy rows that do not yet have lastConfirmedAt.
    if (!confirmedAt) {
      confirmedAt = shelter.updatedAt || nowIso;
      try {
        await sendUpdate({
          TableName: TABLES.SHELTERS,
          Key: { shelterId: shelter.shelterId },
          UpdateExpression:
            'SET lastConfirmedAt = :confirmedAt, unverified = if_not_exists(unverified, :falseVal)',
          ConditionExpression:
            'attribute_exists(shelterId) AND attribute_not_exists(lastConfirmedAt)',
          ExpressionAttributeValues: {
            ':confirmedAt': confirmedAt,
            ':falseVal': false
          }
        });
        backfilledCount += 1;
      } catch (err) {
        if (err?.name === 'ConditionalCheckFailedException') {
          skippedCount += 1;
          continue;
        }
        throw err;
      }
    }

    if (!shelter.unverified && confirmedAt <= cutoffIso) {
      try {
        await sendUpdate({
          TableName: TABLES.SHELTERS,
          Key: { shelterId: shelter.shelterId },
          UpdateExpression: 'SET unverified = :trueVal, updatedAt = :now',
          ConditionExpression:
            'attribute_exists(shelterId) AND (attribute_not_exists(unverified) OR unverified = :falseVal) AND lastConfirmedAt <= :cutoffIso',
          ExpressionAttributeValues: {
            ':trueVal': true,
            ':falseVal': false,
            ':cutoffIso': cutoffIso,
            ':now': nowIso
          }
        });
        markedUnverifiedCount += 1;
      } catch (err) {
        if (err?.name === 'ConditionalCheckFailedException') {
          // Organiser reconfirmed concurrently; safe to skip.
          skippedCount += 1;
        } else {
          console.error(`Failed to mark stale shelter ${shelter.shelterId}:`, err);
        }
      }
    }
  }

  return { checkedShelters: shelters.length, backfilledCount, markedUnverifiedCount, skippedCount };
}

export async function notifyExpiredClaim(claim, nowIso, { sendAlert = sendAlertOnce } = {}) {
  return sendAlert({
    tableName: TABLES.CLAIMS,
    key: { claimId: claim.claimId },
    extraCondition: '#status = :expired',
    extraNames: { '#status': 'status' },
    extraValues: { ':expired': 'EXPIRED' },
    text: buildExpiredClaimAlertText(claim),
    now: nowIso
  });
}

export function createExpireClaimsHandler({
  findExpired = findExpiredClaimedItems,
  expireClaim = expireSingleClaim,
  notifyExpired = notifyExpiredClaim,
  markStale = markStaleShelterNeeds
} = {}) {
  return async function expireClaimsHandler() {
    const nowIso = new Date().toISOString();
    const candidates = await findExpired(nowIso);

    let expiredCount = 0;
    let skippedCount = 0;

    for (const claim of candidates) {
      try {
        await expireClaim(claim, nowIso);
        expiredCount += 1;
        await notifyExpired(claim, nowIso);
      } catch (err) {
        if (err?.name === 'TransactionCanceledException') {
          skippedCount += 1;
        } else {
          console.error(`Failed to expire claim ${claim.claimId}:`, err);
        }
      }
    }

    const staleSummary = await markStale({ nowIso });

    const result = {
      checkedAt: nowIso,
      candidates: candidates.length,
      expiredCount,
      skippedCount,
      ...staleSummary
    };
    console.log(JSON.stringify(result));
    return result;
  };
}

export const handler = createExpireClaimsHandler();
