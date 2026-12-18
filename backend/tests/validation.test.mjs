import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanAreaText,
  normalizeAreaName,
  validateClaimCode,
  validateClaimInput,
  validatePointInput,
  validateShelterInput
} from '../src/lib/validation.mjs';
import { hashClaimCode, toPublicClaim, toVolunteerInitials } from '../src/lib/db.mjs';
import { verifyOrganiserCode } from '../src/lib/http.mjs';
import { pickMostUrgentRun } from '../src/lib/scoring.mjs';
import { buildBoardPayload } from '../src/handlers/board.mjs';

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

test('toPublicClaim strips claimCodeHash and full volunteerName, exposing only initials', () => {
  const hashA = hashClaimCode('ab12cd');
  const hashB = hashClaimCode('AB12CD');
  assert.equal(hashA, hashB);

  const pub = toPublicClaim({
    claimId: 'clm_1',
    volunteerName: 'Maya Rao',
    claimCodeHash: hashA,
    status: 'CLAIMED'
  });
  assert.equal('claimCodeHash' in pub, false);
  assert.equal('volunteerName' in pub, false);
  assert.equal(pub.volunteerInitials, 'M.R.');
  assert.equal(pub.claimId, 'clm_1');
});

test('toVolunteerInitials handles empty, single-name, extra spaces, and non-English names', () => {
  assert.equal(toVolunteerInitials(''), '');
  assert.equal(toVolunteerInitials('   '), '');
  assert.equal(toVolunteerInitials(null), '');
  assert.equal(toVolunteerInitials('Maya'), 'M.');
  assert.equal(toVolunteerInitials('Maya Rao'), 'M.R.');
  assert.equal(toVolunteerInitials('  maya   kumar   rao  '), 'M.K.R.');
  assert.equal(toVolunteerInitials('José García'), 'J.G.');
  assert.equal(toVolunteerInitials('Élodie   Müller'), 'É.M.');
  assert.equal(toVolunteerInitials('अनिता शर्मा'), 'अ.श.');
  assert.equal(toVolunteerInitials('张 伟'), '张.伟.');
});

test('GET /board payload contains no full volunteer names', () => {
  const payload = buildBoardPayload({
    points: [
      {
        pointId: 'pt-1',
        name: 'Depot',
        areaName: 'North Station',
        blanketsAvailable: 5,
        jacketsAvailable: 2
      }
    ],
    shelters: [
      {
        shelterId: 'sh-1',
        name: 'Shelter',
        areaName: 'North Station',
        urgency: 'High',
        blanketsNeeded: 5,
        jacketsNeeded: 2,
        blanketsDelivered: 0,
        jacketsDelivered: 0
      }
    ],
    rawClaims: [
      {
        claimId: 'clm_1',
        pointId: 'pt-1',
        pointName: 'Depot',
        shelterId: 'sh-1',
        shelterName: 'Shelter',
        areaName: 'North Station',
        volunteerName: 'Maya Rao',
        claimCodeHash: 'secret-hash',
        blankets: 2,
        jackets: 0,
        status: 'CLAIMED'
      }
    ]
  });

  const serialized = JSON.stringify(payload);
  assert.equal(serialized.includes('Maya'), false);
  assert.equal(serialized.includes('Rao'), false);
  assert.equal(serialized.includes('volunteerName'), false);
  assert.equal(serialized.includes('claimCodeHash'), false);
  assert.equal(payload.claims[0].volunteerInitials, 'M.R.');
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

test('pickMostUrgentRun scores same-area matches by deliverable items * urgency weight', () => {
  const points = [
    { pointId: 'pt-1', name: 'Depot A', areaName: 'Old Town', blanketsAvailable: 10, jacketsAvailable: 0 },
    { pointId: 'pt-2', name: 'Depot B', areaName: 'North Station', blanketsAvailable: 6, jacketsAvailable: 2 }
  ];
  const shelters = [
    { shelterId: 'sh-1', name: 'Shelter Low', areaName: 'Old Town', urgency: 'Low', blanketsNeeded: 10, jacketsNeeded: 0 },
    { shelterId: 'sh-2', name: 'Shelter High', areaName: 'North Station', urgency: 'High', blanketsNeeded: 6, jacketsNeeded: 2 }
  ];

  // Old Town: 10 items * 1 (Low) = 10; North Station: 8 items * 3 (High) = 24
  const best = pickMostUrgentRun(points, shelters);
  assert.equal(best.shelterId, 'sh-2');
  assert.equal(best.score, 24);
  assert.equal(best.urgency, 'High');
});

test('normalizeAreaName trims, collapses spaces, and reuses existing casing', () => {
  const existing = ['North Station', 'Old Town', 'Riverside'];

  assert.equal(normalizeAreaName('north station', existing), 'North Station');
  assert.equal(normalizeAreaName(' North  Station ', existing), 'North Station');
  assert.equal(normalizeAreaName('  cedar   hill  ', existing), 'cedar hill');
  assert.equal(cleanAreaText('  Oak   Park '), 'Oak Park');

  // Validation rejects single-char names after trimming/collapsing spaces.
  assert.equal(
    validatePointInput({
      name: 'Depot',
      areaName: '  A  ',
      blanketsAvailable: 2,
      jacketsAvailable: 0
    }).ok,
    false
  );
  const validPt = validatePointInput({
    name: 'Depot',
    areaName: '  North   Station ',
    blanketsAvailable: 2,
    jacketsAvailable: 0
  });
  assert.equal(validPt.ok, true);
  assert.equal(validPt.value.areaName, 'North Station');
});
