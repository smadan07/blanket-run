import { ScanCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, TABLES } from '../lib/db.mjs';

const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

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
        ProjectionExpression: 'claimId, pointId, shelterId, blankets, jackets, expiresAt, createdAt',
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

  const exprValues = claim.expiresAt
    ? { ':claimed': 'CLAIMED', ':expired': 'EXPIRED', ':now': nowIso }
    : { ':claimed': 'CLAIMED', ':expired': 'EXPIRED', ':now': nowIso };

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

export async function handler() {
  const nowIso = new Date().toISOString();
  const candidates = await findExpiredClaimedItems(nowIso);

  let expiredCount = 0;
  let skippedCount = 0;

  for (const claim of candidates) {
    try {
      await expireSingleClaim(claim, nowIso);
      expiredCount += 1;
    } catch (err) {
      if (err?.name === 'TransactionCanceledException') {
        // Claim was collected or cancelled concurrently; safe to skip.
        skippedCount += 1;
      } else {
        console.error(`Failed to expire claim ${claim.claimId}:`, err);
      }
    }
  }

  console.log(
    JSON.stringify({ checkedAt: nowIso, candidates: candidates.length, expiredCount, skippedCount })
  );

  return { checkedAt: nowIso, candidates: candidates.length, expiredCount, skippedCount };
}
