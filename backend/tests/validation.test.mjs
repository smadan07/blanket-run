import test from 'node:test';
import assert from 'node:assert/strict';
import { validateClaimCode, validateClaimInput } from '../src/lib/validation.mjs';
import { hashClaimCode, toPublicClaim } from '../src/lib/db.mjs';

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
