import crypto from 'node:crypto';
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, TABLES } from '../lib/db.mjs';
import { resolveCanonicalAreaName } from '../lib/areas.mjs';
import { json, parseBody, verifyOrganiserCode } from '../lib/http.mjs';
import { sendAlertOnce } from '../lib/telegram.mjs';
import { validateShelterInput } from '../lib/validation.mjs';

export function buildHighUrgencyAlertText(shelter) {
  return `High-urgency need: ${shelter.name || shelter.shelterName} (${shelter.areaName}) needs ${shelter.blanketsNeeded} blankets and ${shelter.jacketsNeeded} jackets.`;
}

export function createCreateShelterHandler({
  putShelter,
  resolveArea = resolveCanonicalAreaName,
  sendAlert = sendAlertOnce
} = {}) {
  const saveShelter =
    putShelter ||
    ((shelter) =>
      ddb.send(
        new PutCommand({
          TableName: TABLES.SHELTERS,
          Item: shelter,
          ConditionExpression: 'attribute_not_exists(shelterId)'
        })
      ));

  return async function createShelterHandler(event) {
    const body = parseBody(event);
    if (body === null) {
      return json(400, { message: 'Invalid JSON request body.' });
    }

    const auth = verifyOrganiserCode(event, body);
    if (!auth.ok) {
      return json(auth.status, { message: auth.message });
    }

    const parsed = validateShelterInput(body);
    if (!parsed.ok) {
      return json(400, { message: parsed.message });
    }

    const now = new Date().toISOString();

    try {
      const areaName = await resolveArea(parsed.value.areaName);
      if (areaName.length < 2 || areaName.length > 40) {
        return json(400, { message: 'Area name must be 2 to 40 characters.' });
      }

      const shelter = {
        shelterId: `sh_${crypto.randomUUID().slice(0, 8)}`,
        ...parsed.value,
        areaName,
        blanketsDelivered: 0,
        jacketsDelivered: 0,
        lastConfirmedAt: now,
        unverified: false,
        updatedAt: now
      };

      await saveShelter(shelter);

      if (shelter.urgency === 'High') {
        await sendAlert({
          tableName: TABLES.SHELTERS,
          key: { shelterId: shelter.shelterId },
          extraCondition: 'urgency = :high',
          extraValues: { ':high': 'High' },
          text: buildHighUrgencyAlertText(shelter),
          now
        });
      }

      return json(201, { shelter });
    } catch (err) {
      console.error('Create shelter error:', err);
      return json(500, { message: 'Could not create shelter request.' });
    }
  };
}

export const handler = createCreateShelterHandler();
