import crypto from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand
} from '@aws-sdk/lib-dynamodb';
import { resolveStackConfig } from './seed.mjs';

const TEST_POINT_ID = 'pt-demo-race-test';
const TEST_SHELTER_ID = 'sh-demo-race-test';
const TOTAL_REQUESTS = 20;
const INITIAL_STOCK = 5;

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
}

async function resetTestFixtures(ddb, stack) {
  const now = new Date().toISOString();
  await Promise.all([
    ddb.send(
      new PutCommand({
        TableName: stack.pointsTable,
        Item: {
          pointId: TEST_POINT_ID,
          areaName: 'Demo Frost Test',
          name: 'Demo Race Depot',
          addressHint: 'Fictional test fixture',
          blanketsAvailable: INITIAL_STOCK,
          jacketsAvailable: 0,
          updatedAt: now
        }
      })
    ),
    ddb.send(
      new PutCommand({
        TableName: stack.sheltersTable,
        Item: {
          shelterId: TEST_SHELTER_ID,
          areaName: 'Demo Frost Test',
          name: 'Demo Race Shelter',
          urgency: 'High',
          notes: 'Fictional test fixture',
          blanketsNeeded: 25,
          jacketsNeeded: 0,
          blanketsDelivered: 0,
          jacketsDelivered: 0,
          updatedAt: now
        }
      })
    )
  ]);
}

async function cleanupTestData(ddb, stack, createdClaimIds) {
  await Promise.all([
    ddb.send(new DeleteCommand({ TableName: stack.pointsTable, Key: { pointId: TEST_POINT_ID } })),
    ddb.send(
      new DeleteCommand({ TableName: stack.sheltersTable, Key: { shelterId: TEST_SHELTER_ID } })
    ),
    ...createdClaimIds.map((claimId) =>
      ddb.send(new DeleteCommand({ TableName: stack.claimsTable, Key: { claimId } }))
    )
  ]);
}

// Deliberately naive read-then-write: reads stock, checks >= 1 in JS, then writes without a condition.
async function naiveClaimOnce(ddb, stack, index, createdClaimIds) {
  const res = await ddb.send(
    new GetCommand({ TableName: stack.pointsTable, Key: { pointId: TEST_POINT_ID } })
  );
  const available = res.Item?.blanketsAvailable ?? 0;
  if (available < 1) {
    return { ok: false };
  }

  const claimId = `clm_naive_${crypto.randomUUID().slice(0, 8)}`;
  createdClaimIds.push(claimId);

  await ddb.send(
    new PutCommand({
      TableName: stack.claimsTable,
      Item: {
        claimId,
        pointId: TEST_POINT_ID,
        pointName: 'Demo Race Depot',
        shelterId: TEST_SHELTER_ID,
        shelterName: 'Demo Race Shelter',
        areaName: 'Demo Frost Test',
        volunteerName: `Naive Tester ${index}`,
        blankets: 1,
        jackets: 0,
        status: 'CLAIMED',
        createdAt: new Date().toISOString()
      }
    })
  );

  // Overwrites using the stale value it read earlier (classic lost-update race bug).
  await ddb.send(
    new UpdateCommand({
      TableName: stack.pointsTable,
      Key: { pointId: TEST_POINT_ID },
      UpdateExpression: 'SET blanketsAvailable = :next',
      ExpressionAttributeValues: { ':next': available - 1 }
    })
  );

  return { ok: true, claimId };
}

async function atomicApiClaimOnce(apiUrl, index) {
  const res = await fetch(`${apiUrl}/claims`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pointId: TEST_POINT_ID,
      shelterId: TEST_SHELTER_ID,
      volunteerName: `Atomic Tester ${index}`,
      blankets: 1,
      jackets: 0
    })
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, claimId: data.claim?.claimId };
}

async function main() {
  const stack = await resolveStackConfig();
  const apiUrl = stack.apiUrl.replace(/\/+$/, '');
  assert(apiUrl, 'ApiBaseUrl stack output missing');

  const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const createdClaimIds = [];

  try {
    console.log('=== Naive vs Atomic Concurrency Demo (20 claims vs 5 blankets) ===\n');

    // (a) Naive read-then-write run
    await resetTestFixtures(ddb, stack);
    const naiveResults = await Promise.all(
      Array.from({ length: TOTAL_REQUESTS }, (_, i) =>
        naiveClaimOnce(ddb, stack, i + 1, createdClaimIds)
      )
    );
    const naiveSucceeded = naiveResults.filter((r) => r.ok).length;
    const naivePoint = (
      await ddb.send(new GetCommand({ TableName: stack.pointsTable, Key: { pointId: TEST_POINT_ID } }))
    ).Item;

    console.log('(a) Naive read-then-write:');
    console.log(`    Claims succeeded : ${naiveSucceeded} / ${TOTAL_REQUESTS} (stock was only ${INITIAL_STOCK}!)`);
    console.log(`    Over-claimed by  : ${Math.max(0, naiveSucceeded - INITIAL_STOCK)} blankets`);
    console.log(`    Final DB stock   : ${naivePoint.blanketsAvailable}\n`);

    assert(naiveSucceeded > INITIAL_STOCK, 'Expected naive run to over-claim past 5 units');

    // (b) Real transactional API run
    await resetTestFixtures(ddb, stack);
    const atomicResults = await Promise.all(
      Array.from({ length: TOTAL_REQUESTS }, (_, i) => atomicApiClaimOnce(apiUrl, i + 1))
    );
    for (const r of atomicResults) {
      if (r.claimId) createdClaimIds.push(r.claimId);
    }

    const atomicSucceeded = atomicResults.filter((r) => r.status === 201).length;
    const atomicConflicts = atomicResults.filter((r) => r.status === 409).length;
    const atomicOther = atomicResults.filter((r) => r.status !== 201 && r.status !== 409);
    const statusCounts = atomicResults.reduce((acc, r) => {
      acc[r.status] = (acc[r.status] || 0) + 1;
      return acc;
    }, {});
    const atomicPoint = (
      await ddb.send(new GetCommand({ TableName: stack.pointsTable, Key: { pointId: TEST_POINT_ID } }))
    ).Item;

    console.log('(b) Real transactional POST /claims (DynamoDB TransactWriteItems):');
    console.log(`    Claims succeeded (201) : ${atomicSucceeded} / ${TOTAL_REQUESTS}`);
    console.log(`    Rejected (409 / other) : ${atomicConflicts + atomicOther.length} / ${TOTAL_REQUESTS}`, statusCounts);
    console.log(`    Final DB stock         : ${atomicPoint.blanketsAvailable}\n`);

    assert(
      atomicSucceeded === INITIAL_STOCK,
      `Expected exactly ${INITIAL_STOCK} atomic claims to succeed, got ${atomicSucceeded}`
    );
    assert(
      atomicConflicts >= 1 && atomicSucceeded + atomicConflicts + atomicOther.length === TOTAL_REQUESTS,
      `Expected ${TOTAL_REQUESTS - INITIAL_STOCK} rejections, got ${JSON.stringify(statusCounts)}`
    );
    assert(atomicPoint.blanketsAvailable === 0, `Expected final stock 0, got ${atomicPoint.blanketsAvailable}`);

    console.log('DEMO PASSED: Naive over-claimed, real transactional API allowed exactly 5 with 0 left.');
  } finally {
    await cleanupTestData(ddb, stack, createdClaimIds);
    console.log('Cleaned up isolated test fixtures and demo claims (real board untouched).');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
