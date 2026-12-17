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
  const stack = await resolveStackConfig();
  const apiUrl = stack.apiUrl.replace(/\/+$/, '');
  assert(apiUrl, 'ApiBaseUrl stack output missing');
  assert(stack.expireFunctionName, 'ExpireClaimsFunctionName stack output missing');

  console.log('1. Seeding clean board...');
  await seedDatabase(stack);

  console.log('2. Creating a real claim via POST /claims...');
  const claimRes = await fetch(`${apiUrl}/claims`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pointId: 'pt-north-cafe',
      shelterId: 'sh-north-warmth',
      volunteerName: 'ExpiryTester',
      blankets: 3,
      jackets: 2
    })
  });
  const claimData = await claimRes.json();
  assert(claimRes.status === 201, `Expected 201, got ${claimRes.status}`);
  const claimId = claimData.claim.claimId;
  assert(Boolean(claimData.claim.expiresAt), 'Claim should include expiresAt');

  const boardBefore = await (await fetch(`${apiUrl}/board`)).json();
  const cafeBefore = boardBefore.points.find((p) => p.pointId === 'pt-north-cafe');
  const shelterBefore = boardBefore.shelters.find((s) => s.shelterId === 'sh-north-warmth');
  assert(cafeBefore.blanketsAvailable === 1 && cafeBefore.jacketsAvailable === 3, 'Stock should be deducted');
  assert(shelterBefore.blanketsNeeded === 7 && shelterBefore.jacketsNeeded === 2, 'Need should be deducted');

  console.log('3. Backdating claim expiresAt by 5 minutes in DynamoDB to simulate >2h uncollected...');
  const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const pastIso = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  await ddb.send(
    new UpdateCommand({
      TableName: stack.claimsTable,
      Key: { claimId },
      UpdateExpression: 'SET expiresAt = :past',
      ExpressionAttributeValues: { ':past': pastIso }
    })
  );

  console.log('4. Confirming collect is blocked once expired (HTTP 409)...');
  const collectRes = await fetch(`${apiUrl}/claims/${claimId}/collect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ claimCode: claimData.claimCode })
  });
  assert(collectRes.status === 409, `Expected 409 on expired claim collect, got ${collectRes.status}`);

  console.log(`5. Invoking live EventBridge worker Lambda (${stack.expireFunctionName})...`);
  const lambda = new LambdaClient({});
  const invoke1 = await lambda.send(
    new InvokeCommand({ FunctionName: stack.expireFunctionName, Payload: Buffer.from('{}') })
  );
  const result1 = JSON.parse(Buffer.from(invoke1.Payload).toString('utf8'));
  console.log('   First sweep result:', result1);
  assert(result1.expiredCount === 1, `Expected expiredCount === 1, got ${result1.expiredCount}`);

  console.log('6. Verifying claim is EXPIRED and stock + shelter need are restored...');
  const boardAfter = await (await fetch(`${apiUrl}/board`)).json();
  const expiredClaim = boardAfter.claims.find((c) => c.claimId === claimId);
  const cafeAfter = boardAfter.points.find((p) => p.pointId === 'pt-north-cafe');
  const shelterAfter = boardAfter.shelters.find((s) => s.shelterId === 'sh-north-warmth');
  assert(expiredClaim.status === 'EXPIRED', `Expected status EXPIRED, got ${expiredClaim.status}`);
  assert(cafeAfter.blanketsAvailable === 4 && cafeAfter.jacketsAvailable === 5, 'Point stock must restore');
  assert(shelterAfter.blanketsNeeded === 10 && shelterAfter.jacketsNeeded === 4, 'Shelter need must restore');

  console.log('7. Invoking Lambda a second time to verify idempotency (no double-restore)...');
  const invoke2 = await lambda.send(
    new InvokeCommand({ FunctionName: stack.expireFunctionName, Payload: Buffer.from('{}') })
  );
  const result2 = JSON.parse(Buffer.from(invoke2.Payload).toString('utf8'));
  assert(result2.expiredCount === 0, `Expected 0 expired on second run, got ${result2.expiredCount}`);

  const boardIdempotent = await (await fetch(`${apiUrl}/board`)).json();
  const cafeIdem = boardIdempotent.points.find((p) => p.pointId === 'pt-north-cafe');
  assert(cafeIdem.blanketsAvailable === 4 && cafeIdem.jacketsAvailable === 5, 'No double restore allowed');

  console.log('8. Restoring clean demo board...');
  await seedDatabase(stack);
  console.log('ALL LIVE EVENTBRIDGE EXPIRY & RESTORATION CHECKS PASSED!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
