import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashClaimCode, toPublicClaim } from '../src/lib/db.mjs';
import { buildBoardPayload } from '../src/handlers/board.mjs';
import { createDeliverHandler } from '../src/handlers/deliver.mjs';
import { createPhotoUploadHandler } from '../src/handlers/photo-upload.mjs';
import { createClaimPhotoHandler } from '../src/handlers/claim-photo.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATE_PATH = path.resolve(__dirname, '../template.yaml');

function makeClaim(overrides = {}) {
  return {
    claimId: 'clm_1234abcd',
    pointId: 'pt-north-cafe',
    pointName: 'Snowbell Roasters Depot',
    shelterId: 'sh-north-warmth',
    shelterName: 'Snowdrop Night Shelter',
    areaName: 'North Station',
    volunteerName: 'Maya Rao',
    blankets: 2,
    jackets: 1,
    status: 'COLLECTED',
    claimCodeHash: hashClaimCode('SECRET6'),
    hasProof: false,
    createdAt: '2026-12-19T00:00:00.000Z',
    updatedAt: '2026-12-19T00:05:00.000Z',
    expiresAt: '2026-12-19T02:00:00.000Z',
    ...overrides
  };
}

test('photo-upload rejects invalid input, wrong code, and non-COLLECTED claims before calling S3', async () => {
  const prevBucket = process.env.PROOFS_BUCKET;
  process.env.PROOFS_BUCKET = 'test-proofs-bucket';
  let s3Calls = 0;
  const logs = [];

  let currentClaim = makeClaim({ status: 'COLLECTED' });
  const handler = createPhotoUploadHandler({
    getClaim: async () => ({ Item: currentClaim }),
    createPost: async () => {
      s3Calls += 1;
      return { url: 'https://s3.example.com', fields: { key: 'proofs/clm_1234abcd.jpg' } };
    },
    log: (line) => logs.push(line)
  });

  try {
    // Bad claimId
    const badId = await handler({ pathParameters: { id: '../evil' }, body: JSON.stringify({ claimCode: 'SECRET6' }) });
    assert.equal(badId.statusCode, 400);

    // Missing claimCode
    const noCode = await handler({ pathParameters: { id: 'clm_1234abcd' }, body: JSON.stringify({}) });
    assert.equal(noCode.statusCode, 400);

    // PNG rejected (JPEG only)
    const pngAttempt = await handler({
      pathParameters: { id: 'clm_1234abcd' },
      body: JSON.stringify({ claimCode: 'SECRET6', contentType: 'image/png' })
    });
    assert.equal(pngAttempt.statusCode, 400);

    // Wrong claim code -> 403 before S3
    const wrongCode = await handler({
      pathParameters: { id: 'clm_1234abcd' },
      body: JSON.stringify({ claimCode: 'WRONG99' })
    });
    assert.equal(wrongCode.statusCode, 403);

    // Non-COLLECTED statuses -> 409 before S3
    for (const status of ['CLAIMED', 'DELIVERED', 'CANCELLED', 'EXPIRED']) {
      currentClaim = makeClaim({ status });
      const res = await handler({
        pathParameters: { id: 'clm_1234abcd' },
        body: JSON.stringify({ claimCode: 'SECRET6', contentType: 'image/jpeg' })
      });
      assert.equal(res.statusCode, 409, `Expected 409 for status ${status}`);
    }

    // Missing claim -> 404 before S3
    currentClaim = undefined;
    const missingRes = await handler({
      pathParameters: { id: 'clm_1234abcd' },
      body: JSON.stringify({ claimCode: 'SECRET6' })
    });
    assert.equal(missingRes.statusCode, 404);

    assert.equal(s3Calls, 0);
    const joinedLogs = logs.join('\n');
    assert.equal(joinedLogs.includes('WRONG99'), false);
    assert.equal(joinedLogs.includes('SECRET6'), false);
  } finally {
    process.env.PROOFS_BUCKET = prevBucket;
  }
});

test('photo-upload returns JPEG-only presigned POST for COLLECTED claim and never logs secrets', async () => {
  const prevBucket = process.env.PROOFS_BUCKET;
  process.env.PROOFS_BUCKET = 'test-proofs-bucket';
  let capturedParams = null;
  const logs = [];

  const handler = createPhotoUploadHandler({
    getClaim: async () => ({ Item: makeClaim({ status: 'COLLECTED' }) }),
    createPost: async (params) => {
      capturedParams = params;
      return {
        url: 'https://test-proofs-bucket.s3.amazonaws.com',
        fields: {
          key: 'proofs/clm_1234abcd.jpg',
          'Content-Type': 'image/jpeg',
          'X-Amz-Signature': 'SECRET_SIGNATURE_VALUE'
        }
      };
    },
    log: (line) => logs.push(line)
  });

  try {
    const res = await handler({
      pathParameters: { id: 'clm_1234abcd' },
      body: JSON.stringify({ claimCode: 'secret6', contentType: 'image/jpeg' })
    });
    assert.equal(res.statusCode, 200);
    const data = JSON.parse(res.body);
    assert.equal(data.key, 'proofs/clm_1234abcd.jpg');
    assert.equal(data.expiresIn, 300);
    assert.equal(data.url, 'https://test-proofs-bucket.s3.amazonaws.com');
    assert.equal(capturedParams.Bucket, 'test-proofs-bucket');
    assert.equal(capturedParams.Key, 'proofs/clm_1234abcd.jpg');
    assert.deepEqual(capturedParams.Fields, { 'Content-Type': 'image/jpeg' });
    assert.deepEqual(capturedParams.Conditions, [
      ['eq', '$Content-Type', 'image/jpeg'],
      ['content-length-range', 1, 1500000]
    ]);
    assert.equal(capturedParams.Expires, 300);

    const joinedLogs = logs.join('\n');
    assert.equal(joinedLogs.includes('secret6'), false);
    assert.equal(joinedLogs.includes('SECRET6'), false);
    assert.equal(joinedLogs.includes('https://test-proofs-bucket'), false);
    assert.equal(joinedLogs.includes('SECRET_SIGNATURE_VALUE'), false);
  } finally {
    process.env.PROOFS_BUCKET = prevBucket;
  }
});

test('deliver checks HeadObject when photoUploaded=true, falls back to hasProof=false on 403/404, and works without photo', async () => {
  const prevBucket = process.env.PROOFS_BUCKET;
  process.env.PROOFS_BUCKET = 'test-proofs-bucket';
  let headCalls = 0;
  let lastTransact = null;
  let headBehavior = async () => ({ ContentLength: 42000, ContentType: 'image/jpeg' });

  const handler = createDeliverHandler({
    getClaim: async () => ({ Item: makeClaim({ status: 'COLLECTED' }) }),
    headObject: async (input) => {
      headCalls += 1;
      return headBehavior(input);
    },
    transactWrite: async (input) => {
      lastTransact = input;
    },
    log: () => {}
  });

  try {
    // 1. Without photoUploaded -> no HeadObject call, hasProof: false
    const noPhotoRes = await handler({
      pathParameters: { id: 'clm_1234abcd' },
      body: JSON.stringify({ claimCode: 'SECRET6' })
    });
    assert.equal(noPhotoRes.statusCode, 200);
    assert.equal(headCalls, 0);
    assert.equal(JSON.parse(noPhotoRes.body).claim.hasProof, false);
    assert.equal(lastTransact.TransactItems[0].Update.ExpressionAttributeValues[':hasProof'], false);

    // 2. photoUploaded: true + valid HeadObject -> hasProof: true
    const withPhotoRes = await handler({
      pathParameters: { id: 'clm_1234abcd' },
      body: JSON.stringify({ claimCode: 'SECRET6', photoUploaded: true })
    });
    assert.equal(withPhotoRes.statusCode, 200);
    assert.equal(headCalls, 1);
    assert.equal(JSON.parse(withPhotoRes.body).claim.hasProof, true);
    assert.equal(lastTransact.TransactItems[0].Update.ExpressionAttributeValues[':hasProof'], true);

    // 3. photoUploaded: true + HeadObject returns 403 (missing object without s3:ListBucket) -> still 200 with hasProof: false
    headBehavior = async () => {
      const err = new Error('Forbidden: internal s3 error details');
      err.$metadata = { httpStatusCode: 403 };
      throw err;
    };
    const forbiddenRes = await handler({
      pathParameters: { id: 'clm_1234abcd' },
      body: JSON.stringify({ claimCode: 'SECRET6', photoUploaded: true })
    });
    assert.equal(forbiddenRes.statusCode, 200);
    const forbiddenBody = JSON.parse(forbiddenRes.body);
    assert.equal(forbiddenBody.claim.hasProof, false);
    assert.equal(forbiddenRes.body.includes('Forbidden'), false);

    // 4. photoUploaded: true + oversized file -> still 200 with hasProof: false
    headBehavior = async () => ({ ContentLength: 1_600_000, ContentType: 'image/jpeg' });
    const oversizedRes = await handler({
      pathParameters: { id: 'clm_1234abcd' },
      body: JSON.stringify({ claimCode: 'SECRET6', photoUploaded: true })
    });
    assert.equal(oversizedRes.statusCode, 200);
    assert.equal(JSON.parse(oversizedRes.body).claim.hasProof, false);
  } finally {
    process.env.PROOFS_BUCKET = prevBucket;
  }
});

test('GET /board and toPublicClaim expose only boolean hasProof and never photo URLs or keys', () => {
  const pub = toPublicClaim(makeClaim({ hasProof: true, proofKey: 'proofs/clm_1234abcd.jpg' }));
  assert.equal(pub.hasProof, true);
  assert.equal('proofKey' in pub, false);
  assert.equal('claimCodeHash' in pub, false);

  const payload = buildBoardPayload({
    points: [{ pointId: 'pt-1', name: 'Depot', areaName: 'North Station', blanketsAvailable: 3, jacketsAvailable: 1 }],
    shelters: [{ shelterId: 'sh-1', name: 'Shelter', areaName: 'North Station', urgency: 'High', blanketsNeeded: 3, jacketsNeeded: 1 }],
    rawClaims: [
      makeClaim({ claimId: 'clm_with', hasProof: true }),
      makeClaim({ claimId: 'clm_without', hasProof: undefined })
    ]
  });

  const withProof = payload.claims.find((c) => c.claimId === 'clm_with');
  const withoutProof = payload.claims.find((c) => c.claimId === 'clm_without');
  assert.equal(withProof.hasProof, true);
  assert.equal(withoutProof.hasProof, false);
  assert.equal(JSON.stringify(payload).includes('proofs/'), false);
  assert.equal(JSON.stringify(payload).includes('amazonaws.com'), false);
});

test('GET /claims/{id}/photo requires organiser code, handles expired objects with 404 Photo expired, and never logs secrets', async () => {
  const prevCode = process.env.ORGANISER_CODE;
  const prevBucket = process.env.PROOFS_BUCKET;
  process.env.ORGANISER_CODE = 'ORG-SECRET-1';
  process.env.PROOFS_BUCKET = 'test-proofs-bucket';

  let dbCalls = 0;
  let headCalls = 0;
  let currentClaim = makeClaim({ status: 'DELIVERED', hasProof: true });
  let headValid = true;
  const logs = [];

  const handler = createClaimPhotoHandler({
    getClaim: async () => {
      dbCalls += 1;
      return { Item: currentClaim };
    },
    headObject: async () => {
      headCalls += 1;
      if (!headValid) {
        const err = new Error('Forbidden');
        err.$metadata = { httpStatusCode: 403 };
        throw err;
      }
      return { ContentLength: 1024, ContentType: 'image/jpeg' };
    },
    getPresignedGetUrl: async ({ Bucket, Key }, expiresIn) =>
      `https://${Bucket}.s3.amazonaws.com/${Key}?X-Amz-Expires=${expiresIn}&X-Amz-Signature=TOPSECRET`,
    log: (line) => logs.push(line)
  });

  try {
    // 1. Unauthorized before any DB/S3 calls
    const unauth = await handler({
      pathParameters: { id: 'clm_1234abcd' },
      headers: { 'x-organiser-code': 'WRONG' }
    });
    assert.equal(unauth.statusCode, 403);
    assert.equal(dbCalls, 0);
    assert.equal(headCalls, 0);

    // 2. Claim without proof -> 404
    currentClaim = makeClaim({ status: 'DELIVERED', hasProof: false });
    const noProof = await handler({
      pathParameters: { id: 'clm_1234abcd' },
      headers: { 'x-organiser-code': 'ORG-SECRET-1' }
    });
    assert.equal(noProof.statusCode, 404);
    assert.equal(headCalls, 0);

    // 3. Expired after 7-day lifecycle (HeadObject returns 403/404) -> friendly 404 "Photo expired"
    currentClaim = makeClaim({ status: 'DELIVERED', hasProof: true });
    headValid = false;
    const expired = await handler({
      pathParameters: { id: 'clm_1234abcd' },
      headers: { 'x-organiser-code': 'ORG-SECRET-1' }
    });
    assert.equal(expired.statusCode, 404);
    assert.equal(JSON.parse(expired.body).message, 'Photo expired');

    // 4. Valid object -> 200 presigned GET URL
    headValid = true;
    const ok = await handler({
      pathParameters: { id: 'clm_1234abcd' },
      headers: { 'x-organiser-code': 'ORG-SECRET-1' }
    });
    assert.equal(ok.statusCode, 200);
    const body = JSON.parse(ok.body);
    assert.equal(body.expiresIn, 120);
    assert.match(body.url, /^https:\/\/test-proofs-bucket\.s3\.amazonaws\.com\/proofs\/clm_1234abcd\.jpg/);

    const joinedLogs = logs.join('\n');
    assert.equal(joinedLogs.includes('ORG-SECRET-1'), false);
    assert.equal(joinedLogs.includes('TOPSECRET'), false);
    assert.equal(joinedLogs.includes('https://test-proofs-bucket'), false);
  } finally {
    process.env.ORGANISER_CODE = prevCode;
    process.env.PROOFS_BUCKET = prevBucket;
  }
});

test('template.yaml defines private encrypted 7-day ProofsBucket, strict CORS without *, throttling, and minimal S3 IAM', () => {
  const template = fs.readFileSync(TEMPLATE_PATH, 'utf8');

  // Private bucket + encryption + 7-day lifecycle
  assert.match(template, /BlockPublicAcls:\s*true/);
  assert.match(template, /BlockPublicPolicy:\s*true/);
  assert.match(template, /IgnorePublicAcls:\s*true/);
  assert.match(template, /RestrictPublicBuckets:\s*true/);
  assert.match(template, /SSEAlgorithm:\s*AES256/);
  assert.match(template, /ExpirationInDays:\s*7/);

  // Bucket CORS uses template parameters (Amplify + localhost:5173) and POST only, no *
  assert.match(template, /AmplifyAppUrl:/);
  assert.match(template, /Default:\s*"http:\/\/localhost:5173"/);
  assert.match(template, /- !Ref AmplifyAppUrl/);
  assert.match(template, /- !Ref LocalDevOrigin/);

  // API Gateway throttling for both new routes
  assert.match(template, /"POST \/claims\/\{id\}\/photo-upload":/);
  assert.match(template, /"GET \/claims\/\{id\}\/photo":/);

  // Minimal S3 permissions scoped to ProofsBucket proofs/* and no s3:ListBucket
  assert.equal(template.includes('s3:ListBucket'), false);
  assert.equal(template.includes('s3:*'), false);
  assert.match(template, /Resource:\s*!Sub "\$\{ProofsBucket\.Arn\}\/proofs\/\*"/);
});
