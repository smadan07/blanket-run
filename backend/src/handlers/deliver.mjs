import { HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, hashClaimCode, TABLES, toPublicClaim, toVolunteerInitials } from '../lib/db.mjs';
import { json, parseBody } from '../lib/http.mjs';
import { checkProofExists, getProofKey, isValidClaimId } from '../lib/proofs.mjs';
import { sendAlertOnce } from '../lib/telegram.mjs';
import { validateClaimCode } from '../lib/validation.mjs';

let defaultS3;
function getDefaultS3() {
  if (!defaultS3) {
    defaultS3 = new S3Client({});
  }
  return defaultS3;
}

export function buildDeliveryAlertText(claim, hasProof) {
  const initials =
    toVolunteerInitials(claim.volunteerName) || claim.volunteerInitials || 'Volunteer';
  const from = claim.pointName || 'Collection point';
  const to = claim.shelterName || 'Shelter';
  const area = claim.areaName || 'area';
  const proofSuffix = hasProof ? ' with photo proof' : '';
  return `Delivery confirmed: ${initials} delivered ${claim.blankets} blankets, ${claim.jackets} jackets (${from} -> ${to}, ${area})${proofSuffix}.`;
}

export function createDeliverHandler({
  getClaim,
  headObject,
  transactWrite,
  sendAlert = sendAlertOnce,
  log = console.log
} = {}) {
  const fetchClaim =
    getClaim ||
    ((claimId) => ddb.send(new GetCommand({ TableName: TABLES.CLAIMS, Key: { claimId } })));
  const checkHead =
    headObject ||
    ((input) => getDefaultS3().send(new HeadObjectCommand(input)));
  const runTransact =
    transactWrite ||
    ((input) => ddb.send(new TransactWriteCommand(input)));

  return async function deliverHandler(event) {
    const claimId = event?.pathParameters?.id?.trim();
    if (!isValidClaimId(claimId)) {
      return json(400, { message: 'Claim ID is required.' });
    }

    const body = parseBody(event);
    if (body === null) {
      return json(400, { message: 'Invalid JSON request body.' });
    }

    const parsedCode = validateClaimCode(body);
    if (!parsedCode.ok) {
      return json(400, { message: parsedCode.message });
    }

    const codeHash = hashClaimCode(parsedCode.claimCode);

    try {
      const existingRes = await fetchClaim(claimId);
      const claim = existingRes?.Item;

      if (!claim) {
        return json(404, { message: 'Pickup claim not found.' });
      }
      if (claim.claimCodeHash !== codeHash) {
        return json(403, { message: 'Incorrect private claim code.' });
      }
      if (claim.status !== 'COLLECTED') {
        return json(409, {
          message:
            claim.status === 'CLAIMED'
              ? 'Mark items as collected before marking them delivered.'
              : `Cannot mark delivered because pickup status is ${claim.status}.`
        });
      }

      const bucket = (process.env.PROOFS_BUCKET || '').trim();
      const wantsProof = body.photoUploaded === true;
      const hasProof =
        wantsProof && bucket
          ? await checkProofExists({
              headObject: checkHead,
              bucket,
              key: getProofKey(claimId)
            })
          : false;

      const now = new Date().toISOString();

      await runTransact({
        TransactItems: [
          {
            Update: {
              TableName: TABLES.CLAIMS,
              Key: { claimId },
              UpdateExpression:
                'SET #status = :delivered, hasProof = :hasProof, updatedAt = :now',
              ConditionExpression:
                'attribute_exists(claimId) AND #status = :collected AND claimCodeHash = :codeHash',
              ExpressionAttributeNames: { '#status': 'status' },
              ExpressionAttributeValues: {
                ':collected': 'COLLECTED',
                ':delivered': 'DELIVERED',
                ':hasProof': hasProof,
                ':codeHash': codeHash,
                ':now': now
              }
            }
          },
          {
            Update: {
              TableName: TABLES.SHELTERS,
              Key: { shelterId: claim.shelterId },
              UpdateExpression:
                'SET blanketsDelivered = if_not_exists(blanketsDelivered, :zero) + :b, jacketsDelivered = if_not_exists(jacketsDelivered, :zero) + :j, updatedAt = :now',
              ConditionExpression: 'attribute_exists(shelterId)',
              ExpressionAttributeValues: {
                ':zero': 0,
                ':b': claim.blankets,
                ':j': claim.jackets,
                ':now': now
              }
            }
          }
        ]
      });

      await sendAlert({
        tableName: TABLES.CLAIMS,
        key: { claimId: claim.claimId },
        extraCondition: '#status = :delivered',
        extraNames: { '#status': 'status' },
        extraValues: { ':delivered': 'DELIVERED' },
        text: buildDeliveryAlertText(claim, hasProof),
        now,
        log
      });

      return json(200, {
        claim: toPublicClaim({
          ...claim,
          status: 'DELIVERED',
          hasProof,
          updatedAt: now
        })
      });
    } catch (err) {
      if (err?.name === 'TransactionCanceledException') {
        return json(409, {
          message: 'Pickup status changed while updating. Please refresh the board.'
        });
      }
      log(
        JSON.stringify({
          route: 'deliver',
          status: 500,
          claimId,
          errorName: err?.name || 'Error'
        })
      );
      return json(500, { message: 'Could not mark pickup as delivered.' });
    }
  };
}

export const handler = createDeliverHandler();
