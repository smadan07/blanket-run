import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateClaimCode,
  validateClaimInput,
  validatePointInput,
  validateShelterInput
} from '../src/lib/validation.mjs';
import { hashClaimCode, toPublicClaim } from '../src/lib/db.mjs';
import { verifyOrganiserCode } from '../src/lib/http.mjs';

test('validateClaimInput rejects negative, decimal, and both-zero quantities', () => {
  assert.equal(
    validateClaimInput({
      pointId: 'pt-1',
      shelterId: 'sh-1',
      volunteerName: 'Asha',
      blankets: 0,
      jackets: 0
    }).ok,
    false
  );

  assert.equal(
    validateClaimInput({
      pointId: 'pt-1',
      shelterId: 'sh-1',
      volunteerName: 'Asha',
      blankets: -1,
      jackets: 2
    }).ok,
    false
  );

  assert.equal(
    validateClaimInput({
      pointId: 'pt-1',
      shelterId: 'sh-1',
      volunteerName: 'Asha',
      blankets: 1.5,
      jackets: 0
    }).ok,
    false
  );

  const valid = validateClaimInput({
    pointId: 'pt-1',
    shelterId: 'sh-1',
    volunteerName: 'Asha',
    blankets: 3,
    jackets: 0
  });
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.value, {
    pointId: 'pt-1',
    shelterId: 'sh-1',
    volunteerName: 'Asha',
    blankets: 3,
    jackets: 0
  });
});

test('toPublicClaim strips claimCodeHash and hashClaimCode is case-insensitive', () => {
  const hashA = hashClaimCode('ab12cd');
  const hashB = hashClaimCode('AB12CD');
  assert.equal(hashA, hashB);

  const pub = toPublicClaim({
    claimId: 'clm_1',
    volunteerName: 'Asha',
    claimCodeHash: hashA,
    status: 'CLAIMED'
  });
  assert.equal('claimCodeHash' in pub, false);
  assert.equal(pub.claimId, 'clm_1');
});

test('validateClaimCode requires non-empty code', () => {
  assert.equal(validateClaimCode({}).ok, false);
  assert.equal(validateClaimCode({ claimCode: '  ' }).ok, false);
  assert.equal(validateClaimCode({ claimCode: 'ab12cd' }).claimCode, 'AB12CD');
});

test('validatePointInput and validateShelterInput enforce whole non-negative items and urgency', () => {
  assert.equal(
    validatePointInput({
      name: 'Hall',
      areaName: 'North',
      blanketsAvailable: 0,
      jacketsAvailable: 0
    }).ok,
    false
  );
  assert.equal(
    validatePointInput({
      name: 'Hall',
      areaName: 'North',
      blanketsAvailable: 2.5,
      jacketsAvailable: 1
    }).ok,
    false
  );
  assert.equal(
    validatePointInput({
      name: 'Oak Hall',
      areaName: 'North Station',
      blanketsAvailable: 5,
      jacketsAvailable: 2
    }).ok,
    true
  );

  assert.equal(
    validateShelterInput({
      name: 'Warm Haven',
      areaName: 'North Station',
      urgency: 'Critical',
      blanketsNeeded: 4,
      jacketsNeeded: 0
    }).ok,
    false
  );
  assert.equal(
    validateShelterInput({
      name: 'Warm Haven',
      areaName: 'North Station',
      urgency: 'High',
      blanketsNeeded: 4,
      jacketsNeeded: 0
    }).ok,
    true
  );
});

test('verifyOrganiserCode requires matching configured ORGANISER_CODE', () => {
  const prev = process.env.ORGANISER_CODE;
  try {
    process.env.ORGANISER_CODE = 'WINTER-TEST';
    assert.equal(verifyOrganiserCode({ headers: {} }, {}).status, 403);
    assert.equal(verifyOrganiserCode({ headers: { 'x-organiser-code': 'WRONG' } }).status, 403);
    assert.equal(verifyOrganiserCode({ headers: { 'X-Organiser-Code': 'WINTER-TEST' } }).ok, true);
  } finally {
    process.env.ORGANISER_CODE = prev;
  }
});
