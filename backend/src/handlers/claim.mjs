import crypto from 'node:crypto';
import { GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, generateClaimCode, hashClaimCode, TABLES, toPublicClaim } from '../lib/db.mjs';
import { json, parseBody } from '../lib/http.mjs';
import { validateClaimInput } from '../lib/validation.mjs';

export async function handler(event) {
  const body = parseBody(event);
  if (body === null) {
    return json(400, { message: 'Invalid JSON request body.' });
  }

  const parsed = validateClaimInput(body);
  if (!parsed.ok) {
    return json(400, { message: parsed.message });
  }

  const { pointId, shelterId, volunteerName, blankets, jackets } = parsed.value;

  try {
    const [pointRes, shelterRes] = await Promise.all([
      ddb.send(new GetCommand({ TableName: TABLES.POINTS, Key: { pointId } })),
      ddb.send(new GetCommand({ TableName: TABLES.SHELTERS, Key: { shelterId } }))
    ]);

    const point = pointRes.Item;
    const shelter = shelterRes.Item;

    if (!point) {
      return json(404, { message: 'Collection point not found.' });
    }
    if (!shelter) {
      return json(404, { message: 'Shelter request not found.' });
    }

    if (point.areaName !== shelter.areaName) {
      return json(400, {
        message: `Area mismatch: ${point.name} (${point.areaName}) and ${shelter.name} (${shelter.areaName}) must be in the same area.`
      });
    }

    if (shelter.unverified) {
      return json(409, {
        message:
          'This shelter request is unverified (last confirmed over 24 hours ago). An organiser must reconfirm it before new claims can be made.'
      });
    }

    const claimId = `clm_${crypto.randomUUID().slice(0, 8)}`;
    const claimCode = generateClaimCode(6);
    const claimCodeHash = hashClaimCode(claimCode);
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + 2 * 60 * 60 * 1000).toISOString();

    const claimItem = {
      claimId,
      pointId,
      pointName: point.name,
      shelterId,
      shelterName: shelter.name,
      areaName: point.areaName,
      volunteerName,
      blankets,
      jackets,
      status: 'CLAIMED',
      claimCodeHash,
      createdAt: now,
      updatedAt: now,
      expiresAt
    };

    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Update: {
              TableName: TABLES.POINTS,
              Key: { pointId },
              UpdateExpression:
                'SET blanketsAvailable = blanketsAvailable - :b, jacketsAvailable = jacketsAvailable - :j, updatedAt = :now',
              ConditionExpression:
                'attribute_exists(pointId) AND areaName = :area AND blanketsAvailable >= :b AND jacketsAvailable >= :j',
              ExpressionAttributeValues: {
                ':area': point.areaName,
                ':b': blankets,
                ':j': jackets,
                ':now': now
              }
            }
          },
          {
            Update: {
              TableName: TABLES.SHELTERS,
              Key: { shelterId },
              UpdateExpression:
                'SET blanketsNeeded = blanketsNeeded - :b, jacketsNeeded = jacketsNeeded - :j, updatedAt = :now',
              ConditionExpression:
                'attribute_exists(shelterId) AND areaName = :area AND blanketsNeeded >= :b AND jacketsNeeded >= :j AND (attribute_not_exists(unverified) OR unverified = :falseVal)',
              ExpressionAttributeValues: {
                ':area': point.areaName,
                ':b': blankets,
                ':j': jackets,
                ':falseVal': false,
                ':now': now
              }
            }
          },
          {
            Put: {
              TableName: TABLES.CLAIMS,
              Item: claimItem,
              ConditionExpression: 'attribute_not_exists(claimId)'
            }
          }
        ]
      })
    );

    // Return the private claimCode only to the volunteer who just created this claim.
    return json(201, {
      claim: toPublicClaim(claimItem),
      claimCode
    });
  } catch (err) {
    if (err?.name === 'TransactionCanceledException') {
      const reasons = err.CancellationReasons || [];
      if (reasons[0]?.Code === 'ConditionalCheckFailed') {
        return json(409, {
          message: 'Not enough blankets or jackets left at that collection point. Stock was just claimed by another volunteer.'
        });
      }
      if (reasons[1]?.Code === 'ConditionalCheckFailed') {
        return json(409, {
          message: 'That shelter no longer needs that many items. Please check the refreshed shelter need.'
        });
      }
      return json(409, {
        message: 'Stock changed while processing your claim. Please refresh and try again.'
      });
    }

    console.error('Claim error:', err);
    return json(500, { message: 'Could not create claim.' });
  }
}
