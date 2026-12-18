import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPickupShareUrl, buildShelterShareUrl } from '../src/utils/whatsapp.js';

test('buildShelterShareUrl encodes shelter name, area, urgency, needed items, and app URL', () => {
  const url = buildShelterShareUrl(
    {
      name: 'Snowdrop Night Shelter',
      areaName: 'North Station',
      urgency: 'High',
      blanketsNeeded: 10,
      jacketsNeeded: 4
    },
    'https://prod.d2onp7pksnac5f.amplifyapp.com'
  );

  assert.ok(url.startsWith('https://wa.me/?text='));
  const decoded = decodeURIComponent(url.replace('https://wa.me/?text=', ''));
  assert.match(decoded, /Snowdrop Night Shelter/);
  assert.match(decoded, /North Station/);
  assert.match(decoded, /High/);
  assert.match(decoded, /10 blankets, 4 jackets/);
  assert.match(decoded, /https:\/\/prod\.d2onp7pksnac5f\.amplifyapp\.com/);
});

test('buildPickupShareUrl includes items, depot, shelter, and time left, and never claim code', () => {
  const url = buildPickupShareUrl(
    {
      blankets: 2,
      jackets: 1,
      pointName: 'Snowbell Roasters Depot',
      shelterName: 'Snowdrop Night Shelter',
      areaName: 'North Station',
      status: 'CLAIMED',
      claimCode: 'SECRET9'
    },
    '1h 55m left to collect'
  );

  assert.ok(url.startsWith('https://wa.me/?text='));
  const decoded = decodeURIComponent(url.replace('https://wa.me/?text=', ''));
  assert.match(decoded, /2 blankets, 1 jackets/);
  assert.match(decoded, /Snowbell Roasters Depot/);
  assert.match(decoded, /Snowdrop Night Shelter/);
  assert.match(decoded, /1h 55m left to collect/);
  assert.doesNotMatch(decoded, /SECRET9/);
});
