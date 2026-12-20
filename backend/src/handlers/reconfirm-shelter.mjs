import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, TABLES } from '../lib/db.mjs';
import { json, parseBody, verifyOrganiserCode } from '../lib/http.mjs';

export function createReconfirmShelterHandler({
  sendUpdate = (input) => ddb.send(new UpdateCommand(input))
} = {}) {
  return async function reconfirmShelterHandler(event) {
    const shelterId = event?.pathParameters?.id?.trim();
    if (!shelterId) {
      return json(400, { message: 'Shelter ID is required.' });
    }

    const body = parseBody(event);
    if (body === null) {
      return json(400, { message: 'Invalid JSON request body.' });
    }

    const auth = verifyOrganiserCode(event, body);
    if (!auth.ok) {
      return json(auth.status, { message: auth.message });
    }

    const now = new Date().toISOString();

    try {
      const res = await sendUpdate({
        TableName: TABLES.SHELTERS,
        Key: { shelterId },
        UpdateExpression:
          'SET lastConfirmedAt = :now, unverified = :falseVal, updatedAt = :now',
        ConditionExpression: 'attribute_exists(shelterId)',
        ExpressionAttributeValues: {
          ':now': now,
          ':falseVal': false
        },
        ReturnValues: 'ALL_NEW'
      });

      return json(200, { shelter: res.Attributes });
    } catch (err) {
      if (err?.name === 'ConditionalCheckFailedException') {
        return json(404, { message: 'Shelter request not found.' });
      }
      console.error('Reconfirm shelter error:', err);
      return json(500, { message: 'Could not reconfirm shelter request.' });
    }
  };
}

export const handler = createReconfirmShelterHandler();
