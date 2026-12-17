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
    if (claim.status !== 'COLLECTED') {
      return json(409, {
        message:
          claim.status === 'CLAIMED'
            ? 'Mark items as collected before marking them delivered.'
            : `Cannot mark delivered because pickup status is ${claim.status}.`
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
              UpdateExpression: 'SET #status = :delivered, updatedAt = :now',
              ConditionExpression:
                'attribute_exists(claimId) AND #status = :collected AND claimCodeHash = :codeHash',
              ExpressionAttributeNames: { '#status': 'status' },
              ExpressionAttributeValues: {
                ':collected': 'COLLECTED',
                ':delivered': 'DELIVERED',
                ':codeHash': codeHash,
                ':now': now
              }
            }
          },
          {
            Update: {
              TableName: TABLES.SHELTERS,
              Key: { shelterId: claim.shelterId },
              UpdateExpression:
                'SET blanketsDelivered = if_not_exists(blanketsDelivered, :zero) + :b, jacketsDelivered = if_not_exists(jacketsDelivered, :zero) + :j, updatedAt = :now',
              ConditionExpression: 'attribute_exists(shelterId)',
              ExpressionAttributeValues: {
                ':zero': 0,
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
      claim: toPublicClaim({ ...claim, status: 'DELIVERED', updatedAt: now })
    });
  } catch (err) {
    if (err?.name === 'TransactionCanceledException') {
      return json(409, {
        message: 'Pickup status changed while updating. Please refresh the board.'
      });
    }
    console.error('Deliver error:', err);
    return json(500, { message: 'Could not mark pickup as delivered.' });
  }
}
