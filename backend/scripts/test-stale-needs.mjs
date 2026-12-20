import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { DynamoDBDocumentClient, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { resolveStackConfig, seedDatabase } from './seed.mjs';

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
}

async function main() {
  const orgCode = (process.env.ORGANISER_CODE || '').trim();
  if (!orgCode) {
    console.error('Set ORGANISER_CODE env var before running test:stale');
    process.exit(1);
  }

  const stack = await resolveStackConfig();
  const apiUrl = stack.apiUrl.replace(/\/+$/, '');
  assert(apiUrl && stack.expireFunctionName, 'ApiBaseUrl and ExpireClaimsFunctionName required');

  console.log('1. Seeding clean board...');
  await seedDatabase(stack);

  console.log('2. Creating and collecting an in-progress claim on Snowdrop Night Shelter...');
  const claim1Res = await fetch(`${apiUrl}/claims`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pointId: 'pt-north-cafe',
      shelterId: 'sh-north-warmth',
      volunteerName: 'InProgressTester',
      blankets: 2,
      jackets: 0
    })
  });
  const claim1 = await claim1Res.json();
  assert(claim1Res.status === 201, `Expected 201, got ${claim1Res.status}`);

  const collectRes = await fetch(`${apiUrl}/claims/${claim1.claim.claimId}/collect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ claimCode: claim1.claimCode })
  });
  assert(collectRes.status === 200, 'Expected COLLECTED 200');

  console.log('3. Backdating sh-north-warmth and sh-river-haven lastConfirmedAt by 25 hours...');
  const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const staleIso = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
  for (const shelterId of ['sh-north-warmth', 'sh-river-haven']) {
    await ddb.send(
      new UpdateCommand({
        TableName: stack.sheltersTable,
        Key: { shelterId },
        UpdateExpression: 'SET lastConfirmedAt = :stale, unverified = :falseVal',
        ExpressionAttributeValues: { ':stale': staleIso, ':falseVal': false }
      })
    );
  }

  console.log(`4. Invoking scheduled Lambda (${stack.expireFunctionName})...`);
  const lambda = new LambdaClient({});
  const inv = await lambda.send(
    new InvokeCommand({ FunctionName: stack.expireFunctionName, Payload: Buffer.from('{}') })
  );
  const summary = JSON.parse(Buffer.from(inv.Payload).toString('utf8'));
  console.log('   Scheduled sweep result:', summary);
  assert(summary.markedUnverifiedCount === 2, `Expected 2 marked unverified, got ${summary.markedUnverifiedCount}`);

  console.log('5. Verifying unverified shelters are excluded from Most Urgent Run and new claims...');
  const board1 = await (await fetch(`${apiUrl}/board`)).json();
  const northSh = board1.shelters.find((s) => s.shelterId === 'sh-north-warmth');
  assert(northSh.unverified === true, 'Expected sh-north-warmth.unverified === true');
  assert(
    board1.mostUrgentRun?.shelterId === 'sh-oldtown-hearth',
    `Expected verified Old Town shelter as Most Urgent Run, got ${board1.mostUrgentRun?.shelterId}`
  );

  const blockedClaim = await fetch(`${apiUrl}/claims`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pointId: 'pt-north-cafe',
      shelterId: 'sh-north-warmth',
      volunteerName: 'NewBlocked',
      blankets: 1,
      jackets: 0
    })
  });
  assert(blockedClaim.status === 409, `Expected 409 for unverified shelter claim, got ${blockedClaim.status}`);

  console.log('6. Verifying in-progress COLLECTED claim can still be delivered normally...');
  const deliverRes = await fetch(`${apiUrl}/claims/${claim1.claim.claimId}/deliver`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ claimCode: claim1.claimCode })
  });
  assert(deliverRes.status === 200, `Expected in-progress deliver 200, got ${deliverRes.status}`);

  console.log('7. Testing POST /shelters/{id}/reconfirm (403 wrong code, 200 valid code)...');
  const badReconfirm = await fetch(`${apiUrl}/shelters/sh-north-warmth/reconfirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-organiser-code': 'WRONG' },
    body: '{}'
  });
  assert(badReconfirm.status === 403, `Expected 403 on bad code, got ${badReconfirm.status}`);

  const okReconfirm = await fetch(`${apiUrl}/shelters/sh-north-warmth/reconfirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-organiser-code': orgCode },
    body: '{}'
  });
  assert(okReconfirm.status === 200, `Expected 200 on reconfirm, got ${okReconfirm.status}`);
  const reconfirmed = await okReconfirm.json();
  assert(reconfirmed.shelter.unverified === false, 'Expected unverified=false after reconfirm');

  console.log('8. Confirming new claim succeeds again once reconfirmed...');
  const allowedClaim = await fetch(`${apiUrl}/claims`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pointId: 'pt-north-cafe',
      shelterId: 'sh-north-warmth',
      volunteerName: 'AfterReconfirm',
      blankets: 1,
      jackets: 0
    })
  });
  assert(allowedClaim.status === 201, `Expected 201 after reconfirm, got ${allowedClaim.status}`);

  console.log('9. Restoring clean demo board...');
  await seedDatabase(stack);
  console.log('ALL STALE NEEDS & RECONFIRM CHECKS PASSED!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
