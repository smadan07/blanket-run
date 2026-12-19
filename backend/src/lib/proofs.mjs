export const MAX_PROOF_BYTES = 1_500_000;
export const PROOF_CONTENT_TYPE = 'image/jpeg';
export const PRESIGNED_POST_EXPIRES_SECONDS = 300;
export const PRESIGNED_GET_EXPIRES_SECONDS = 120;

export function isValidClaimId(claimId) {
  return typeof claimId === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(claimId);
}

export function getProofKey(claimId) {
  return `proofs/${claimId}.jpg`;
}

export function isValidProofHead(headRes) {
  const size = Number(headRes?.ContentLength);
  if (!Number.isFinite(size) || size < 1 || size > MAX_PROOF_BYTES) {
    return false;
  }
  const contentType = String(headRes?.ContentType || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  return contentType === PROOF_CONTENT_TYPE;
}

/**
 * Checks whether a valid JPEG proof exists in S3.
 * Treats any S3 error (including 403 when s3:ListBucket is omitted or 404 when expired/missing)
 * as "no proof" without throwing or leaking error details.
 */
export async function checkProofExists({ headObject, bucket, key }) {
  if (!bucket || !key) return false;
  try {
    const headRes = await headObject({ Bucket: bucket, Key: key });
    return isValidProofHead(headRes);
  } catch {
    return false;
  }
}
