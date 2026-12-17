import crypto from 'node:crypto';
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, TABLES } from '../lib/db.mjs';
import { json, parseBody, verifyOrganiserCode } from '../lib/http.mjs';
import { validatePointInput } from '../lib/validation.mjs';

export async function handler(event) {
  const body = parseBody(event);
  if (body === null) {
    return json(400, { message: 'Invalid JSON request body.' });
  }

  const auth = verifyOrganiserCode(event, body);
  if (!auth.ok) {
    return json(auth.status, { message: auth.message });
  }

  const parsed = validatePointInput(body);
  if (!parsed.ok) {
    return json(400, { message: parsed.message });
  }

  const now = new Date().toISOString();
  const point = {
    pointId: `pt_${crypto.randomUUID().slice(0, 8)}`,
    ...parsed.value,
    updatedAt: now
  };

  try {
    await ddb.send(
      new PutCommand({
        TableName: TABLES.POINTS,
        Item: point,
        ConditionExpression: 'attribute_not_exists(pointId)'
      })
    );
    return json(201, { point });
  } catch (err) {
    console.error('Create point error:', err);
    return json(500, { message: 'Could not create collection point.' });
  }
}
