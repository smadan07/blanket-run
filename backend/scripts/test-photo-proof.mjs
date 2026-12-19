import { resolveStackConfig, seedDatabase } from './seed.mjs';

// Minimal valid 1x1 JPEG (fictional test image, 160 bytes)
const FICTIONAL_JPEG_BYTES = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
  'base64'
);

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
}

async function req(apiUrl, path, options = {}) {
  const res = await fetch(`${apiUrl}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function main() {
  const stack = await resolveStackConfig();
  const apiUrl = (process.argv[2] || process.env.API_URL || stack.apiUrl || '').replace(/\/+$/, '');
  assert(apiUrl, 'ApiBaseUrl is required');

  console.log('1. Seeding clean board...');
  await seedDatabase(stack);

  console.log('2. Creating claim A (with photo proof) and collecting it...');
  const claimA = await req(apiUrl, '/claims', {
    method: 'POST',
    body: JSON.stringify({
      pointId: 'pt-north-cafe',
      shelterId: 'sh-north-warmth',
      volunteerName: 'PhotoTester',
      blankets: 2,
      jackets: 1
    })
  });
  assert(claimA.status === 201, `Expected 201 on claimA, got ${claimA.status}`);
  const idA = claimA.data.claim.claimId;
  const codeA = claimA.data.claimCode;

  // Reject photo-upload while CLAIMED
  const beforeCollect = await req(apiUrl, `/claims/${idA}/photo-upload`, {
    method: 'POST',
    body: JSON.stringify({ claimCode: codeA, contentType: 'image/jpeg' })
  });
  assert(beforeCollect.status === 409, `Expected 409 while CLAIMED, got ${beforeCollect.status}`);

  const collectA = await req(apiUrl, `/claims/${idA}/collect`, {
    method: 'POST',
    body: JSON.stringify({ claimCode: codeA })
  });
  assert(collectA.status === 200, `Expected 200 on collectA, got ${collectA.status}`);

  // Reject wrong code and PNG content-type
  const badCode = await req(apiUrl, `/claims/${idA}/photo-upload`, {
    method: 'POST',
    body: JSON.stringify({ claimCode: 'WRONG1', contentType: 'image/jpeg' })
  });
  assert(badCode.status === 403, `Expected 403 for wrong code, got ${badCode.status}`);

  const badType = await req(apiUrl, `/claims/${idA}/photo-upload`, {
    method: 'POST',
    body: JSON.stringify({ claimCode: codeA, contentType: 'image/png' })
  });
  assert(badType.status === 400, `Expected 400 for image/png, got ${badType.status}`);

  console.log('3. Requesting presigned POST and uploading fictional JPEG directly to S3...');
  const presign = await req(apiUrl, `/claims/${idA}/photo-upload`, {
    method: 'POST',
    body: JSON.stringify({ claimCode: codeA, contentType: 'image/jpeg' })
  });
  assert(presign.status === 200, `Expected 200 from photo-upload, got ${presign.status}`);
  assert(presign.data.key === `proofs/${idA}.jpg`, `Unexpected key: ${presign.data.key}`);
  assert(presign.data.expiresIn === 300, `Unexpected expiresIn: ${presign.data.expiresIn}`);

  const form = new FormData();
  for (const [k, v] of Object.entries(presign.data.fields)) {
    form.append(k, v);
  }
  form.append('file', new Blob([FICTIONAL_JPEG_BYTES], { type: 'image/jpeg' }), 'proof.jpg');

  const s3UploadRes = await fetch(presign.data.url, { method: 'POST', body: form });
  assert(
    s3UploadRes.status === 204 || s3UploadRes.status === 201 || s3UploadRes.status === 200,
    `Expected S3 presigned POST 204/201, got ${s3UploadRes.status}`
  );

  console.log('4. Marking claim A delivered with photoUploaded: true...');
  const deliverA = await req(apiUrl, `/claims/${idA}/deliver`, {
    method: 'POST',
    body: JSON.stringify({ claimCode: codeA, photoUploaded: true })
  });
  assert(deliverA.status === 200, `Expected 200 on deliverA, got ${deliverA.status}`);
  assert(deliverA.data.claim.hasProof === true, 'Expected hasProof: true on delivered claimA');

  console.log('5. Verifying GET /board returns hasProof: true and NO photo URL...');
  const board = await req(apiUrl, '/board');
  assert(board.status === 200, 'Expected GET /board 200');
  const itemA = board.data.claims.find((c) => c.claimId === idA);
  assert(itemA && itemA.hasProof === true, 'Board must show hasProof: true');
  assert(!JSON.stringify(board.data).includes('proofs/'), 'Board must never leak S3 keys or URLs');

  console.log('6. Verifying organiser-protected GET /claims/{id}/photo...');
  const unauthPhoto = await req(apiUrl, `/claims/${idA}/photo`, { method: 'GET' });
  assert(unauthPhoto.status === 403, `Expected 403 without organiser code, got ${unauthPhoto.status}`);

  const orgCode = (process.env.ORGANISER_CODE || '').trim();
  if (orgCode) {
    const orgPhoto = await req(apiUrl, `/claims/${idA}/photo`, {
      method: 'GET',
      headers: { 'x-organiser-code': orgCode }
    });
    assert(orgPhoto.status === 200, `Expected 200 with organiser code, got ${orgPhoto.status}`);
    assert(orgPhoto.data.url && orgPhoto.data.expiresIn === 120, 'Expected presigned GET URL');

    const imgGet = await fetch(orgPhoto.data.url);
    assert(imgGet.status === 200, `Expected 200 fetching presigned GET URL, got ${imgGet.status}`);
    assert(imgGet.headers.get('content-type') === 'image/jpeg', 'Expected image/jpeg from S3');
  } else {
    console.log('   (Skipping authenticated GET /claims/{id}/photo check because ORGANISER_CODE env var is unset.)');
  }

  console.log('7. Testing fallback: claim B delivered with photoUploaded: true but NO S3 object...');
  const claimB = await req(apiUrl, '/claims', {
    method: 'POST',
    body: JSON.stringify({
      pointId: 'pt-north-cafe',
      shelterId: 'sh-north-warmth',
      volunteerName: 'NoPhotoTester',
      blankets: 1,
      jackets: 0
    })
  });
  assert(claimB.status === 201, 'Expected 201 on claimB');
  const idB = claimB.data.claim.claimId;
  const codeB = claimB.data.claimCode;
  await req(apiUrl, `/claims/${idB}/collect`, { method: 'POST', body: JSON.stringify({ claimCode: codeB }) });
  const deliverB = await req(apiUrl, `/claims/${idB}/deliver`, {
    method: 'POST',
    body: JSON.stringify({ claimCode: codeB, photoUploaded: true })
  });
  assert(deliverB.status === 200, `Expected 200 even when S3 photo missing, got ${deliverB.status}`);
  assert(deliverB.data.claim.hasProof === false, 'Expected hasProof: false when S3 object missing');

  console.log('8. Restoring clean board...');
  await seedDatabase(stack);
  console.log('ALL LIVE PHOTO PROOF CHECKS PASSED!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
