import { resolveStackConfig, seedDatabase } from './seed.mjs';

async function req(apiUrl, path, options = {}) {
  const res = await fetch(`${apiUrl}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
}

async function main() {
  const stack = await resolveStackConfig();
  const apiUrl = (process.argv[2] || process.env.API_URL || stack.apiUrl || '').replace(/\/+$/, '');
  if (!apiUrl) {
    console.error('Usage: node scripts/test-concurrency.mjs <API_BASE_URL>');
    process.exit(1);
  }

  console.log('1. Seeding DynamoDB directly via local script...');
  await seedDatabase(stack);

  console.log(`2. Confirming public /seed route is disabled at ${apiUrl}/seed ...`);
  const publicSeed = await req(apiUrl, '/seed', { method: 'POST' });
  assert(
    publicSeed.status === 404,
    `Expected 404 for removed /seed route, got ${publicSeed.status}`
  );

  console.log('3. Testing server validation (area mismatch + invalid quantities)...');
  const mismatch = await req(apiUrl, '/claims', {
    method: 'POST',
    body: JSON.stringify({
      pointId: 'pt-north-cafe',
      shelterId: 'sh-oldtown-hearth',
      volunteerName: 'Test',
      blankets: 1,
      jackets: 0
    })
  });
  assert(mismatch.status === 400, `Expected 400 for area mismatch, got ${mismatch.status}`);

  const zeroQty = await req(apiUrl, '/claims', {
    method: 'POST',
    body: JSON.stringify({
      pointId: 'pt-north-cafe',
      shelterId: 'sh-north-warmth',
      volunteerName: 'Test',
      blankets: 0,
      jackets: 0
    })
  });
  assert(zeroQty.status === 400, `Expected 400 for 0/0 quantities, got ${zeroQty.status}`);

  console.log('4. Firing TWO simultaneous POST /claims for the last 4 blankets at Snowbell Roasters Depot...');
  const payloadA = {
    pointId: 'pt-north-cafe',
    shelterId: 'sh-north-warmth',
    volunteerName: 'Maya Rao',
    blankets: 4,
    jackets: 0
  };
  const payloadB = {
    pointId: 'pt-north-cafe',
    shelterId: 'sh-north-warmth',
    volunteerName: 'Liam Patel',
    blankets: 4,
    jackets: 0
  };

  const [resA, resB] = await Promise.all([
    req(apiUrl, '/claims', { method: 'POST', body: JSON.stringify(payloadA) }),
    req(apiUrl, '/claims', { method: 'POST', body: JSON.stringify(payloadB) })
  ]);

  console.log(`   Volunteer A -> HTTP ${resA.status}`, resA.data.message || resA.data.claim?.claimId);
  console.log(`   Volunteer B -> HTTP ${resB.status}`, resB.data.message || resB.data.claim?.claimId);

  const statuses = [resA.status, resB.status].sort();
  assert(
    statuses[0] === 201 && statuses[1] === 409,
    `Expected [201, 409] for concurrent claims, got [${statuses.join(', ')}]`
  );

  const winner = resA.status === 201 ? resA.data : resB.data;
  assert(
    typeof winner.claimCode === 'string' && winner.claimCode.length === 6,
    'Winner must receive 6-char private claimCode'
  );

  console.log('5. Checking GET /board stock accuracy, urgency card, and claimCode privacy...');
  const board1 = await req(apiUrl, '/board');
  assert(board1.status === 200, 'Expected GET /board 200');
  assert(board1.data.mostUrgentRun && board1.data.mostUrgentRun.score > 0, 'Expected mostUrgentRun on board');
  const cafe = board1.data.points.find((p) => p.pointId === 'pt-north-cafe');
  const shelter = board1.data.shelters.find((s) => s.shelterId === 'sh-north-warmth');
  assert(cafe.blanketsAvailable === 0, `Expected 0 blankets left, got ${cafe.blanketsAvailable}`);
  assert(shelter.blanketsNeeded === 6, `Expected 6 blankets needed, got ${shelter.blanketsNeeded}`);
  assert(
    board1.data.claims.every(
      (c) => !('claimCode' in c) && !('claimCodeHash' in c) && !('volunteerName' in c)
    ),
    'GET /board must NEVER expose claimCode, claimCodeHash, or full volunteerName'
  );
  const boardJson = JSON.stringify(board1.data);
  assert(
    !boardJson.includes('Maya') && !boardJson.includes('Rao') && !boardJson.includes('Liam') && !boardJson.includes('Patel'),
    'GET /board must NOT contain full volunteer names'
  );
  assert(
    board1.data.claims.some((c) => c.volunteerInitials === 'M.R.' || c.volunteerInitials === 'L.P.'),
    'GET /board claims should display initials'
  );

  const claimId = winner.claim.claimId;
  const code = winner.claimCode;

  console.log('6. Verifying private claim code check and cancel-only-while-CLAIMED...');
  const badCollect = await req(apiUrl, `/claims/${claimId}/collect`, {
    method: 'POST',
    body: JSON.stringify({ claimCode: 'WRONG1' })
  });
  assert(badCollect.status === 403, `Expected 403 for wrong code, got ${badCollect.status}`);

  const collected = await req(apiUrl, `/claims/${claimId}/collect`, {
    method: 'POST',
    body: JSON.stringify({ claimCode: code })
  });
  assert(collected.status === 200 && collected.data.claim.status === 'COLLECTED', 'Expected status COLLECTED');

  const cancelAfterCollect = await req(apiUrl, `/claims/${claimId}/cancel`, {
    method: 'POST',
    body: JSON.stringify({ claimCode: code })
  });
  assert(
    cancelAfterCollect.status === 409,
    `Expected 409 when cancelling COLLECTED pickup, got ${cancelAfterCollect.status}`
  );

  const delivered = await req(apiUrl, `/claims/${claimId}/deliver`, {
    method: 'POST',
    body: JSON.stringify({ claimCode: code })
  });
  assert(delivered.status === 200 && delivered.data.claim.status === 'DELIVERED', 'Expected status DELIVERED');

  console.log('7. Testing CLAIMED -> CANCELLED stock restoration...');
  const claim2 = await req(apiUrl, '/claims', {
    method: 'POST',
    body: JSON.stringify({
      pointId: 'pt-north-hall',
      shelterId: 'sh-north-warmth',
      volunteerName: 'Noah',
      blankets: 2,
      jackets: 1
    })
  });
  assert(claim2.status === 201, 'Expected second claim 201');
  const cancelled = await req(apiUrl, `/claims/${claim2.data.claim.claimId}/cancel`, {
    method: 'POST',
    body: JSON.stringify({ claimCode: claim2.data.claimCode })
  });
  assert(cancelled.status === 200 && cancelled.data.claim.status === 'CANCELLED', 'Expected status CANCELLED');

  const board2 = await req(apiUrl, '/board');
  const hall = board2.data.points.find((p) => p.pointId === 'pt-north-hall');
  assert(hall.blanketsAvailable === 12 && hall.jacketsAvailable === 6, 'Stock should restore after cancel');

  console.log('7b. Checking organiser-code protection on POST /points and POST /shelters...');
  const unauthPoint = await req(apiUrl, '/points', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Unauthorized Point',
      areaName: 'North Station',
      blanketsAvailable: 2,
      jacketsAvailable: 1
    })
  });
  assert(unauthPoint.status === 403, `Expected 403 without organiser code, got ${unauthPoint.status}`);

  const unauthShelter = await req(apiUrl, '/shelters', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Unauthorized Shelter',
      areaName: 'North Station',
      urgency: 'High',
      blanketsNeeded: 2,
      jacketsNeeded: 1
    })
  });
  assert(unauthShelter.status === 403, `Expected 403 without organiser code, got ${unauthShelter.status}`);

  const orgCode = (process.env.ORGANISER_CODE || '').trim();
  if (orgCode) {
    const badQty = await req(apiUrl, '/points', {
      method: 'POST',
      headers: { 'x-organiser-code': orgCode },
      body: JSON.stringify({
        name: 'Bad Stock Point',
        areaName: 'North Station',
        blanketsAvailable: 0,
        jacketsAvailable: 0
      })
    });
    assert(badQty.status === 400, `Expected 400 for 0/0 stock, got ${badQty.status}`);

    const createdPt = await req(apiUrl, '/points', {
      method: 'POST',
      headers: { 'x-organiser-code': orgCode },
      body: JSON.stringify({
        name: 'Maple Depot',
        areaName: 'North Station',
        addressHint: '5 Maple Ave',
        blanketsAvailable: 3,
        jacketsAvailable: 2
      })
    });
    assert(createdPt.status === 201, `Expected 201 for valid point, got ${createdPt.status}`);

    const createdSh = await req(apiUrl, '/shelters', {
      method: 'POST',
      headers: { 'x-organiser-code': orgCode },
      body: JSON.stringify({
        name: 'Cedar Refuge',
        areaName: 'North Station',
        urgency: 'High',
        blanketsNeeded: 4,
        jacketsNeeded: 2
      })
    });
    assert(createdSh.status === 201, `Expected 201 for valid shelter, got ${createdSh.status}`);
  }

  console.log('8. Restoring clean demo board via local seed script...');
  await seedDatabase(stack);

  console.log('ALL LIVE CONCURRENCY, PRIVACY, AND STATE-MACHINE CHECKS PASSED!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
