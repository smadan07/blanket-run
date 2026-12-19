import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AREA_COORDINATES,
  fetchAreaMinTemp,
  mapTempToColdBoost,
  parseOpenMeteoMinTemp
} from '../src/lib/weather.mjs';
import { syncAllAreaWeather } from '../src/handlers/sync-weather.mjs';
import { pickMostUrgentRun } from '../src/lib/scoring.mjs';
import { buildBoardPayload } from '../src/handlers/board.mjs';

test('mapTempToColdBoost maps tonight minimum temperature cleanly', () => {
  assert.equal(mapTempToColdBoost(4), 1.5);
  assert.equal(mapTempToColdBoost(2.5), 1.5);
  assert.equal(mapTempToColdBoost(-1), 1.5);
  assert.equal(mapTempToColdBoost(4.1), 1.25);
  assert.equal(mapTempToColdBoost(8), 1.25);
  assert.equal(mapTempToColdBoost(8.1), 1.0);
  assert.equal(mapTempToColdBoost(15), 1.0);
  assert.equal(mapTempToColdBoost(null), 1.0);
  assert.equal(mapTempToColdBoost(Number.NaN), 1.0);
});

test('parseOpenMeteoMinTemp and fetchAreaMinTemp handle valid responses and errors safely', async () => {
  assert.equal(parseOpenMeteoMinTemp({ daily: { temperature_2m_min: [3.4] } }), 3.4);
  assert.equal(parseOpenMeteoMinTemp({ daily: { temperature_2m_min: [] } }), null);
  assert.equal(parseOpenMeteoMinTemp({}), null);

  const ok = await fetchAreaMinTemp(AREA_COORDINATES['North Station'], {
    fetchImpl: async (url) => {
      assert.match(url, /api\.open-meteo\.com\/v1\/forecast/);
      assert.match(url, /Asia%2FKolkata/);
      return {
        ok: true,
        json: async () => ({ daily: { temperature_2m_min: [6.2] } })
      };
    }
  });
  assert.deepEqual(ok, { ok: true, minTempC: 6.2 });

  const httpFail = await fetchAreaMinTemp(AREA_COORDINATES['North Station'], {
    fetchImpl: async () => ({ ok: false, status: 503 })
  });
  assert.deepEqual(httpFail, { ok: false, minTempC: null });

  const timeoutFail = await fetchAreaMinTemp(AREA_COORDINATES['North Station'], {
    fetchImpl: async () => {
      throw new Error('Timeout');
    }
  });
  assert.deepEqual(timeoutFail, { ok: false, minTempC: null });
});

test('syncAllAreaWeather stores multiplier on success and preserves previous value on error', async () => {
  const store = {
    'Old Town': {
      areaName: 'Old Town',
      minTempC: 3.0,
      multiplier: 1.5,
      simulated: false,
      updatedAt: '2026-12-19T12:00:00.000Z'
    }
  };

  let callCount = 0;
  const summary = await syncAllAreaWeather({
    coordinates: {
      'North Station': { lat: 28.66, lng: 77.22 },
      'Old Town': { lat: 28.65, lng: 77.24 }
    },
    fetchImpl: async () => {
      callCount += 1;
      if (callCount === 1) {
        return {
          ok: true,
          json: async () => ({ daily: { temperature_2m_min: [3.5] } })
        };
      }
      throw new Error('Simulated Open-Meteo outage');
    },
    putWeather: async (item) => {
      store[item.areaName] = item;
    }
  });

  assert.equal(summary.updatedCount, 1);
  assert.equal(summary.keptPreviousCount, 1);
  assert.equal(store['North Station'].minTempC, 3.5);
  assert.equal(store['North Station'].multiplier, 1.5);
  // Previous value for Old Town was NOT overwritten!
  assert.equal(store['Old Town'].minTempC, 3.0);
  assert.equal(store['Old Town'].multiplier, 1.5);
  assert.equal(store['Old Town'].updatedAt, '2026-12-19T12:00:00.000Z');
});

test('pickMostUrgentRun applies cold-wave boost and buildBoardPayload exposes coldAlert', () => {
  const points = [
    { pointId: 'pt-north', name: 'North Depot', areaName: 'North Station', blanketsAvailable: 14, jacketsAvailable: 0 },
    { pointId: 'pt-river', name: 'River Depot', areaName: 'Riverside', blanketsAvailable: 20, jacketsAvailable: 0 }
  ];
  const shelters = [
    { shelterId: 'sh-north', name: 'North Shelter', areaName: 'North Station', urgency: 'High', blanketsNeeded: 14, jacketsNeeded: 0 },
    { shelterId: 'sh-river', name: 'River Shelter', areaName: 'Riverside', urgency: 'High', blanketsNeeded: 20, jacketsNeeded: 0 }
  ];
  const weatherItems = [
    { areaName: 'North Station', minTempC: 2.5, multiplier: 1.5, simulated: true, updatedAt: '2026-12-19T18:00:00.000Z' },
    { areaName: 'Riverside', minTempC: 11.0, multiplier: 1.0, simulated: false, updatedAt: '2026-12-19T18:00:00.000Z' }
  ];

  // Without cold boost: Riverside = 20*3 = 60, North = 14*3 = 42.
  // With 1.5x cold boost on North Station: North = 42*1.5 = 63 > 60!
  const payload = buildBoardPayload({ points, shelters, rawClaims: [], weatherItems });
  assert.equal(payload.mostUrgentRun.areaName, 'North Station');
  assert.equal(payload.mostUrgentRun.score, 63);
  assert.equal(payload.mostUrgentRun.coldMultiplier, 1.5);
  assert.equal(payload.mostUrgentRun.simulated, true);
  assert.match(payload.mostUrgentRun.reason, /cold boost/i);
  assert.match(payload.mostUrgentRun.reason, /simulated/i);
  assert.equal(payload.coldAlert.areaName, 'North Station');
  assert.equal(payload.coldAlert.minTempC, 2.5);
  assert.equal(payload.coldAlert.simulated, true);
});
