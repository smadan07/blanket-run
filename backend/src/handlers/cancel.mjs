import { GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, hashClaimCode, TABLES, toPublicClaim } from '../lib/db.mjs';
import { json, parseBody } from '../lib/http.mjs';
import { validateClaimCode } from '../lib/validation.mjs';

export async function handler(event) {
  const claimId = event?.pathParameters?.id?.trim();
  if (!claimId) {
    return json(400, { message: 'Claim ID is required.' });
  }

  const body = parseBody(event);
  if (body === null) {
    return json(400, { message: 'Invalid JSON request body.' });
  }

  const parsedCode = validateClaimCode(body);
  if (!parsedCode.ok) {
    return json(400, { message: parsedCode.message });
  }

  const codeHash = hashClaimCode(parsedCode.claimCode);

  try {
    const existingRes = await ddb.send(
      new GetCommand({ TableName: TABLES.CLAIMS, Key: { claimId } })
    );
    const claim = existingRes.Item;

    if (!claim) {
      return json(404, { message: 'Pickup claim not found.' });
    }
    if (claim.claimCodeHash !== codeHash) {
      return json(403, { message: 'Incorrect private claim code.' });
    }
    if (claim.status !== 'CLAIMED') {
      return json(409, {
        message: `Cancel is only allowed while status is CLAIMED (current status: ${claim.status}).`
      });
    }

    const now = new Date().toISOString();

    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Update: {
              TableName: TABLES.CLAIMS,
              Key: { claimId },
              UpdateExpression: 'SET #status = :cancelled, updatedAt = :now',
              ConditionExpression:
                'attribute_exists(claimId) AND #status = :claimed AND claimCodeHash = :codeHash',
              ExpressionAttributeNames: { '#status': 'status' },
              ExpressionAttributeValues: {
                ':claimed': 'CLAIMED',
                ':cancelled': 'CANCELLED',
                ':codeHash': codeHash,
                ':now': now
              }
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
                ':now': now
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
                ':now': now
              }
            }
          }
        ]
      })
    );

    return json(200, {
      claim: toPublicClaim({ ...claim, status: 'CANCELLED', updatedAt: now })
    });
  } catch (err) {
    if (err?.name === 'TransactionCanceledException') {
      return json(409, {
        message: 'Pickup status changed while cancelling. Please refresh the board.'
      });
    }
    console.error('Cancel error:', err);
    return json(500, { message: 'Could not cancel pickup claim.' });
  }
}
