import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAreaName } from '../src/utils/area.js';

test('frontend normalizeAreaName collapses spaces and reuses existing spelling', () => {
  const existing = ['North Station', 'Old Town', 'Riverside'];

  assert.equal(normalizeAreaName('north station', existing), 'North Station');
  assert.equal(normalizeAreaName(' North  Station ', existing), 'North Station');
  assert.equal(normalizeAreaName('  Pine   Ridge  ', existing), 'Pine Ridge');
});
