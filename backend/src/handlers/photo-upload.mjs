import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { ddb, hashClaimCode, TABLES } from '../lib/db.mjs';
import { json, parseBody } from '../lib/http.mjs';
import {
  getProofKey,
  isValidClaimId,
  MAX_PROOF_BYTES,
  PRESIGNED_POST_EXPIRES_SECONDS,
  PROOF_CONTENT_TYPE
} from '../lib/proofs.mjs';
import { validateClaimCode } from '../lib/validation.mjs';

let defaultS3;
function getDefaultS3() {
  if (!defaultS3) {
    defaultS3 = new S3Client({});
  }
  return defaultS3;
}

export function validatePhotoUploadInput(body) {
  const codeCheck = validateClaimCode(body);
  if (!codeCheck.ok) {
    return codeCheck;
  }

  const rawType = body?.contentType;
  if (rawType !== undefined) {
    const normalized = typeof rawType === 'string' ? rawType.trim().toLowerCase() : '';
    if (normalized !== PROOF_CONTENT_TYPE) {
      return {
        ok: false,
        message: 'Only JPEG delivery photos (image/jpeg) are supported.'
      };
    }
  }

  return {
    ok: true,
    claimCode: codeCheck.claimCode,
    contentType: PROOF_CONTENT_TYPE
  };
}

export function createPhotoUploadHandler({
  getClaim,
  createPost,
  log = console.log
} = {}) {
  const fetchClaim =
    getClaim ||
    ((claimId) => ddb.send(new GetCommand({ TableName: TABLES.CLAIMS, Key: { claimId } })));
  const signPost =
    createPost ||
    ((params) => createPresignedPost(getDefaultS3(), params));

  return async function photoUploadHandler(event) {
    const claimId = event?.pathParameters?.id?.trim();
    if (!isValidClaimId(claimId)) {
      return json(400, { message: 'Valid Claim ID is required.' });
    }

    const body = parseBody(event);
    if (body === null) {
      return json(400, { message: 'Invalid JSON request body.' });
    }

    const parsed = validatePhotoUploadInput(body);
    if (!parsed.ok) {
      return json(400, { message: parsed.message });
    }

    const bucket = (process.env.PROOFS_BUCKET || '').trim();
    if (!bucket) {
      return json(503, { message: 'Delivery photo uploads are not configured.' });
    }

    try {
      const existingRes = await fetchClaim(claimId);
      const claim = existingRes?.Item;

      if (!claim) {
        return json(404, { message: 'Pickup claim not found.' });
      }

      const codeHash = hashClaimCode(parsed.claimCode);
      if (claim.claimCodeHash !== codeHash) {
        log(JSON.stringify({ route: 'photo-upload', status: 403, claimId }));
        return json(403, { message: 'Incorrect private claim code.' });
      }

      if (claim.status !== 'COLLECTED') {
        return json(409, {
          message:
            claim.status === 'CLAIMED'
              ? 'Mark items as collected before uploading a delivery photo.'
              : `Cannot upload delivery photo because pickup status is ${claim.status}.`
        });
      }

      const key = getProofKey(claimId);
      const presigned = await signPost({
        Bucket: bucket,
        Key: key,
        Fields: {
          'Content-Type': PROOF_CONTENT_TYPE
        },
        Conditions: [
          ['eq', '$Content-Type', PROOF_CONTENT_TYPE],
          ['content-length-range', 1, MAX_PROOF_BYTES]
        ],
        Expires: PRESIGNED_POST_EXPIRES_SECONDS
      });

      // Never log claimCode, presigned URL, or form fields.
      log(JSON.stringify({ route: 'photo-upload', status: 200, claimId }));

      return json(200, {
        url: presigned.url,
        fields: presigned.fields,
        key,
        expiresIn: PRESIGNED_POST_EXPIRES_SECONDS
      });
    } catch (err) {
      log(
        JSON.stringify({
          route: 'photo-upload',
          status: 500,
          claimId,
          errorName: err?.name || 'Error'
        })
      );
      return json(500, { message: 'Could not prepare delivery photo upload.' });
    }
  };
}

export const handler = createPhotoUploadHandler();
