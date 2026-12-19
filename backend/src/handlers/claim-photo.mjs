import { GetObjectCommand, HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, TABLES } from '../lib/db.mjs';
import { json, verifyOrganiserCode } from '../lib/http.mjs';
import {
  checkProofExists,
  getProofKey,
  isValidClaimId,
  PRESIGNED_GET_EXPIRES_SECONDS
} from '../lib/proofs.mjs';

let defaultS3;
function getDefaultS3() {
  if (!defaultS3) {
    defaultS3 = new S3Client({});
  }
  return defaultS3;
}

export function createClaimPhotoHandler({
  getClaim,
  headObject,
  getPresignedGetUrl,
  log = console.log
} = {}) {
  const fetchClaim =
    getClaim ||
    ((claimId) => ddb.send(new GetCommand({ TableName: TABLES.CLAIMS, Key: { claimId } })));
  const checkHead =
    headObject ||
    ((input) => getDefaultS3().send(new HeadObjectCommand(input)));
  const signGet =
    getPresignedGetUrl ||
    ((input, expiresIn) =>
      getSignedUrl(getDefaultS3(), new GetObjectCommand(input), { expiresIn }));

  return async function claimPhotoHandler(event) {
    const auth = verifyOrganiserCode(event);
    if (!auth.ok) {
      log(JSON.stringify({ route: 'claim-photo', status: auth.status, reason: 'auth_failed' }));
      return json(auth.status, { message: auth.message });
    }

    const claimId = event?.pathParameters?.id?.trim();
    if (!isValidClaimId(claimId)) {
      return json(400, { message: 'Valid Claim ID is required.' });
    }

    const bucket = (process.env.PROOFS_BUCKET || '').trim();
    if (!bucket) {
      return json(503, { message: 'Delivery photos are not configured.' });
    }

    try {
      const existingRes = await fetchClaim(claimId);
      const claim = existingRes?.Item;
      if (!claim) {
        return json(404, { message: 'Pickup claim not found.' });
      }
      if (!claim.hasProof) {
        return json(404, { message: 'No delivery photo for this claim.' });
      }

      const key = getProofKey(claimId);
      const exists = await checkProofExists({
        headObject: checkHead,
        bucket,
        key
      });

      if (!exists) {
        log(JSON.stringify({ route: 'claim-photo', status: 404, claimId, reason: 'expired' }));
        return json(404, { message: 'Photo expired' });
      }

      const url = await signGet(
        { Bucket: bucket, Key: key },
        PRESIGNED_GET_EXPIRES_SECONDS
      );

      // Never log organiserCode or presigned URL.
      log(JSON.stringify({ route: 'claim-photo', status: 200, claimId }));

      return json(200, {
        url,
        expiresIn: PRESIGNED_GET_EXPIRES_SECONDS
      });
    } catch (err) {
      log(
        JSON.stringify({
          route: 'claim-photo',
          status: 500,
          claimId,
          errorName: err?.name || 'Error'
        })
      );
      return json(500, { message: 'Could not retrieve delivery photo.' });
    }
  };
}

export const handler = createClaimPhotoHandler();
