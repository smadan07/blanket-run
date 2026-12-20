import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { hashClaimCode, toPublicClaim } from '../src/lib/db.mjs';
import { isTelegramConfigured, sendAlertOnce, sendTelegram } from '../src/lib/telegram.mjs';
import { createCreateShelterHandler } from '../src/handlers/create-shelter.mjs';
import { createDeliverHandler } from '../src/handlers/deliver.mjs';
import { createExpireClaimsHandler, notifyExpiredClaim } from '../src/handlers/expire-claims.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const templateYaml = fs.readFileSync(path.join(__dirname, '../template.yaml'), 'utf8');

test('isTelegramConfigured requires both non-empty token and chat id', () => {
  assert.equal(isTelegramConfigured({ TELEGRAM_BOT_TOKEN: '', TELEGRAM_CHAT_ID: '' }), false);
  assert.equal(isTelegramConfigured({ TELEGRAM_BOT_TOKEN: 'abc', TELEGRAM_CHAT_ID: '   ' }), false);
  assert.equal(
    isTelegramConfigured({ TELEGRAM_BOT_TOKEN: 'bot-tok', TELEGRAM_CHAT_ID: '-100123' }),
    true
  );
});

test('sendTelegram skips network call when token or chat id is empty', async () => {
  let called = 0;
  const res = await sendTelegram('Hello group', {
    token: '',
    chatId: '-100123',
    fetchImpl: async () => {
      called += 1;
      return { ok: true, status: 200 };
    }
  });
  assert.deepEqual(res, { sent: false, skipped: true });
  assert.equal(called, 0);
});

test('sendTelegram posts expected JSON once without retries and logs only safe status', async () => {
  const logs = [];
  let fetchCalls = 0;
  let capturedUrl = '';
  let capturedBody = null;

  const okRes = await sendTelegram('Short test alert', {
    token: '123456:SECRET_BOT_TOKEN',
    chatId: '-100998877',
    log: (msg) => logs.push(msg),
    fetchImpl: async (url, init) => {
      fetchCalls += 1;
      capturedUrl = url;
      capturedBody = JSON.parse(init.body);
      assert.ok(init.signal);
      return { ok: true, status: 200 };
    }
  });

  assert.deepEqual(okRes, { sent: true, status: 200 });
  assert.equal(fetchCalls, 1);
  assert.equal(capturedUrl, 'https://api.telegram.org/bot123456:SECRET_BOT_TOKEN/sendMessage');
  assert.deepEqual(capturedBody, { chat_id: '-100998877', text: 'Short test alert' });
  assert.equal(logs.length, 1);
  assert.equal(logs[0].includes('SECRET_BOT_TOKEN'), false);
  assert.equal(logs[0].includes('-100998877'), false);
  assert.equal(logs[0].includes('Short test alert'), false);
  assert.deepEqual(JSON.parse(logs[0]), { service: 'telegram', ok: true, status: 200 });

  // Network/timeout failure: zero retries, no throw, no leaked secret or text.
  const errLogs = [];
  let errCalls = 0;
  const failRes = await sendTelegram('Private alert body', {
    token: '999:ANOTHER_SECRET',
    chatId: '-100555',
    timeoutMs: 25,
    log: (msg) => errLogs.push(msg),
    fetchImpl: async () => {
      errCalls += 1;
      const err = new Error('network failed for https://api.telegram.org/bot999:ANOTHER_SECRET');
      err.name = 'AbortError';
      throw err;
    }
  });

  assert.deepEqual(failRes, { sent: false, status: 0 });
  assert.equal(errCalls, 1);
  assert.equal(errLogs[0].includes('ANOTHER_SECRET'), false);
  assert.equal(errLogs[0].includes('Private alert body'), false);
  assert.deepEqual(JSON.parse(errLogs[0]), {
    service: 'telegram',
    ok: false,
    status: 0,
    error: 'AbortError'
  });
});

test('sendAlertOnce enforces conditional alertedAt update to stop duplicates', async () => {
  let alertSet = false;
  let telegramCalls = 0;

  const mockUpdate = async (input) => {
    assert.ok(input.ConditionExpression.includes('attribute_not_exists(alertedAt)'));
    assert.equal(input.UpdateExpression, 'SET alertedAt = :alertedAt');
    if (alertSet) {
      const err = new Error('already alerted');
      err.name = 'ConditionalCheckFailedException';
      throw err;
    }
    alertSet = true;
  };

  const mockSend = async () => {
    telegramCalls += 1;
    return { sent: true, status: 200 };
  };

  const first = await sendAlertOnce({
    tableName: 'ClaimsTable',
    key: { claimId: 'cl_1' },
    extraCondition: '#status = :delivered',
    extraNames: { '#status': 'status' },
    extraValues: { ':delivered': 'DELIVERED' },
    text: 'Delivery confirmed',
    isConfigured: true,
    sendUpdate: mockUpdate,
    sendTelegramImpl: mockSend
  });
  const second = await sendAlertOnce({
    tableName: 'ClaimsTable',
    key: { claimId: 'cl_1' },
    extraCondition: '#status = :delivered',
    extraNames: { '#status': 'status' },
    extraValues: { ':delivered': 'DELIVERED' },
    text: 'Delivery confirmed',
    isConfigured: true,
    sendUpdate: mockUpdate,
    sendTelegramImpl: mockSend
  });

  assert.deepEqual(first, { sent: true, status: 200 });
  assert.deepEqual(second, { sent: false, duplicate: true });
  assert.equal(telegramCalls, 1);
});

test('create-shelter alerts only on High urgency and protects organiser code', async () => {
  process.env.ORGANISER_CODE = 'TEST-ORG-2026';
  const sentAlerts = [];
  const saved = [];

  const handler = createCreateShelterHandler({
    resolveArea: async (area) => area,
    putShelter: async (item) => saved.push(item),
    sendAlert: async (payload) => {
      sentAlerts.push(payload);
      return { sent: true, status: 200 };
    }
  });

  const makeEvent = (urgency) => ({
    headers: { 'x-organiser-code': 'TEST-ORG-2026' },
    body: JSON.stringify({
      name: 'Frost Haven',
      areaName: 'North Station',
      blanketsNeeded: 10,
      jacketsNeeded: 4,
      urgency
    })
  });

  const medRes = await handler(makeEvent('Medium'));
  assert.equal(medRes.statusCode, 201);
  assert.equal(sentAlerts.length, 0);

  const highRes = await handler(makeEvent('High'));
  assert.equal(highRes.statusCode, 201);
  assert.equal(sentAlerts.length, 1);
  assert.match(sentAlerts[0].text, /High-urgency need: Frost Haven \(North Station\) needs 10 blankets and 4 jackets\./);
  assert.equal(saved.length, 2);
});

test('deliver sends initials-only alert without claim code and succeeds even if Telegram fails', async () => {
  const alerts = [];
  const claim = {
    claimId: 'cl_deliver_1',
    pointId: 'pt_1',
    pointName: 'Pine Library',
    shelterId: 'sh_1',
    shelterName: 'Warm Hearth',
    areaName: 'Riverside',
    volunteerName: 'Maya Rao',
    blankets: 3,
    jackets: 2,
    status: 'COLLECTED',
    claimCodeHash: hashClaimCode('AB12CD')
  };

  const handler = createDeliverHandler({
    getClaim: async () => ({ Item: claim }),
    transactWrite: async () => ({}),
    sendAlert: async (payload) => {
      alerts.push(payload);
      return { sent: false, status: 500 };
    },
    log: () => {}
  });

  const res = await handler({
    pathParameters: { id: 'cl_deliver_1' },
    body: JSON.stringify({ claimCode: 'AB12CD', photoUploaded: false })
  });

  assert.equal(res.statusCode, 200);
  assert.equal(alerts.length, 1);
  assert.match(alerts[0].text, /M\.R\. delivered 3 blankets, 2 jackets \(Pine Library -> Warm Hearth, Riverside\)\./);
  assert.equal(alerts[0].text.includes('Maya Rao'), false);
  assert.equal(alerts[0].text.includes('AB12CD'), false);

  const publicClaim = toPublicClaim({ ...claim, alertedAt: '2026-12-20T00:00:00.000Z' });
  assert.equal('alertedAt' in publicClaim, false);
  assert.equal('claimCodeHash' in publicClaim, false);
  assert.equal('volunteerName' in publicClaim, false);
  assert.equal(publicClaim.volunteerInitials, 'M.R.');
});

test('expire-claims triggers alert after expiring and ignores duplicates', async () => {
  let alerted = false;
  let telegramCount = 0;

  const claim = {
    claimId: 'cl_exp_1',
    pointId: 'pt_1',
    pointName: 'North Depot',
    shelterId: 'sh_1',
    shelterName: 'Hope Shelter',
    areaName: 'North Station',
    blankets: 4,
    jackets: 1
  };

  const notify = (item, nowIso) =>
    notifyExpiredClaim(item, nowIso, {
      sendAlert: (opts) =>
        sendAlertOnce({
          ...opts,
          tableName: opts.tableName || 'ClaimsTable',
          isConfigured: true,
          sendUpdate: async () => {
            if (alerted) {
              const err = new Error('dup');
              err.name = 'ConditionalCheckFailedException';
              throw err;
            }
            alerted = true;
          },
          sendTelegramImpl: async (text) => {
            telegramCount += 1;
            assert.match(text, /Claim expired: 4 blankets, 1 jackets released back to stock/);
            return { sent: true, status: 200 };
          }
        })
    });

  const handler = createExpireClaimsHandler({
    findExpired: async () => [claim],
    expireClaim: async () => {},
    notifyExpired: notify,
    markStale: async () => ({
      checkedShelters: 0,
      backfilledCount: 0,
      markedUnverifiedCount: 0,
      skippedCount: 0
    })
  });

  const first = await handler();
  const second = await handler();

  assert.equal(first.expiredCount, 1);
  assert.equal(second.expiredCount, 1);
  assert.equal(telegramCount, 1);
});

test('template.yaml marks Telegram parameters NoEcho with empty defaults', () => {
  assert.match(templateYaml, /TelegramBotToken:\r?\n\s+Type: String\r?\n\s+NoEcho: true\r?\n\s+Default: ""/);
  assert.match(templateYaml, /TelegramChatId:\r?\n\s+Type: String\r?\n\s+NoEcho: true\r?\n\s+Default: ""/);
  assert.match(templateYaml, /TELEGRAM_BOT_TOKEN: !Ref TelegramBotToken/);
  assert.match(templateYaml, /TELEGRAM_CHAT_ID: !Ref TelegramChatId/);
});
