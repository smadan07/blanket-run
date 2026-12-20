import test from 'node:test';
import assert from 'node:assert/strict';
import { markStaleShelterNeeds } from '../src/handlers/expire-claims.mjs';
import { createReconfirmShelterHandler } from '../src/handlers/reconfirm-shelter.mjs';
import { pickMostUrgentRun } from '../src/lib/scoring.mjs';

test('markStaleShelterNeeds backfills missing lastConfirmedAt and marks stale needs using short threshold', async () => {
  const nowIso = '2026-12-20T12:00:00.000Z';
  const updatedCalls = [];

  const shelters = [
    // Legacy row without lastConfirmedAt (old updatedAt -> backfilled and marked unverified)
    { shelterId: 'sh-legacy', updatedAt: '2026-12-20T11:59:50.000Z' },
    // Freshly confirmed shelter (2 seconds ago -> stays verified under 5s threshold)
    { shelterId: 'sh-fresh', lastConfirmedAt: '2026-12-20T11:59:58.000Z', unverified: false },
    // Stale shelter (10 seconds ago -> marked unverified under 5s threshold)
    { shelterId: 'sh-stale', lastConfirmedAt: '2026-12-20T11:59:50.000Z', unverified: false },
    // Already unverified -> skipped
    { shelterId: 'sh-already', lastConfirmedAt: '2026-12-20T10:00:00.000Z', unverified: true }
  ];

  const summary = await markStaleShelterNeeds({
    nowIso,
    maxAgeMs: 5000, // short 5s threshold in unit test
    scanShelters: async () => shelters,
    sendUpdate: async (input) => {
      updatedCalls.push(input);
    }
  });

  assert.equal(summary.checkedShelters, 4);
  assert.equal(summary.backfilledCount, 1);
  assert.equal(summary.markedUnverifiedCount, 2); // sh-legacy + sh-stale
  assert.ok(updatedCalls.some((c) => c.Key.shelterId === 'sh-legacy' && c.ConditionExpression.includes('attribute_not_exists(lastConfirmedAt)')));
  assert.ok(updatedCalls.some((c) => c.Key.shelterId === 'sh-stale' && c.ConditionExpression.includes('lastConfirmedAt <= :cutoffIso')));
});

test('markStaleShelterNeeds skips ConditionalCheckFailedException when reconfirmed concurrently', async () => {
  const summary = await markStaleShelterNeeds({
    nowIso: '2026-12-20T12:00:00.000Z',
    maxAgeMs: 1000,
    scanShelters: async () => [
      { shelterId: 'sh-race', lastConfirmedAt: '2026-12-20T11:59:00.000Z', unverified: false }
    ],
    sendUpdate: async () => {
      const err = new Error('Condition failed');
      err.name = 'ConditionalCheckFailedException';
      throw err;
    }
  });

  assert.equal(summary.markedUnverifiedCount, 0);
  assert.equal(summary.skippedCount, 1);
});

test('pickMostUrgentRun excludes unverified shelters', () => {
  const points = [
    { pointId: 'pt-1', name: 'Depot A', areaName: 'Riverside', blanketsAvailable: 20, jacketsAvailable: 0 },
    { pointId: 'pt-2', name: 'Depot B', areaName: 'Old Town', blanketsAvailable: 5, jacketsAvailable: 0 }
  ];
  const shelters = [
    { shelterId: 'sh-1', name: 'Unverified High', areaName: 'Riverside', urgency: 'High', unverified: true, blanketsNeeded: 20, jacketsNeeded: 0 },
    { shelterId: 'sh-2', name: 'Verified Medium', areaName: 'Old Town', urgency: 'Medium', unverified: false, blanketsNeeded: 5, jacketsNeeded: 0 }
  ];

  const best = pickMostUrgentRun(points, shelters);
  assert.equal(best.shelterId, 'sh-2');
});

test('reconfirm-shelter requires organiser code and resets unverified and lastConfirmedAt', async () => {
  const prev = process.env.ORGANISER_CODE;
  process.env.ORGANISER_CODE = 'WINTER-TEST';
  let capturedInput = null;

  const handler = createReconfirmShelterHandler({
    sendUpdate: async (input) => {
      capturedInput = input;
      return {
        Attributes: {
          shelterId: input.Key.shelterId,
          unverified: false,
          lastConfirmedAt: input.ExpressionAttributeValues[':now']
        }
      };
    }
  });

  try {
    const unauth = await handler({
      pathParameters: { id: 'sh-1' },
      headers: { 'x-organiser-code': 'WRONG' },
      body: '{}'
    });
    assert.equal(unauth.statusCode, 403);
    assert.equal(capturedInput, null);

    const ok = await handler({
      pathParameters: { id: 'sh-1' },
      headers: { 'x-organiser-code': 'WINTER-TEST' },
      body: '{}'
    });
    assert.equal(ok.statusCode, 200);
    const body = JSON.parse(ok.body);
    assert.equal(body.shelter.unverified, false);
    assert.ok(body.shelter.lastConfirmedAt);
    assert.equal(capturedInput.ConditionExpression, 'attribute_exists(shelterId)');
  } finally {
    process.env.ORGANISER_CODE = prev;
  }
});
