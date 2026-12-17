import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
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
  const now = new Date().toISOString();

  try {
    const res = await ddb.send(
      new UpdateCommand({
        TableName: TABLES.CLAIMS,
        Key: { claimId },
        UpdateExpression: 'SET #status = :collected, updatedAt = :now',
        ConditionExpression:
          'attribute_exists(claimId) AND #status = :claimed AND claimCodeHash = :codeHash AND (attribute_not_exists(expiresAt) OR expiresAt > :now)',
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: {
          ':claimed': 'CLAIMED',
          ':collected': 'COLLECTED',
          ':codeHash': codeHash,
          ':now': now
        },
        ReturnValues: 'ALL_NEW'
      })
    );

    return json(200, { claim: toPublicClaim(res.Attributes) });
  } catch (err) {
    if (err?.name === 'ConditionalCheckFailedException') {
      const existing = await ddb.send(
        new GetCommand({ TableName: TABLES.CLAIMS, Key: { claimId } })
      );
      if (!existing.Item) {
        return json(404, { message: 'Pickup claim not found.' });
      }
      if (existing.Item.claimCodeHash !== codeHash) {
        return json(403, { message: 'Incorrect private claim code.' });
      }
      if (
        existing.Item.status === 'CLAIMED' &&
        existing.Item.expiresAt &&
        existing.Item.expiresAt <= now
      ) {
        return json(409, {
          message: 'This pickup claim expired after 2 hours without collection.'
        });
      }
      return json(409, {
        message: `Cannot mark collected because pickup status is ${existing.Item.status}.`
      });
    }

    console.error('Collect error:', err);
    return json(500, { message: 'Could not mark pickup as collected.' });
  }
}
