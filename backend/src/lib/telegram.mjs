import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ddb } from './db.mjs';

const DEFAULT_TIMEOUT_MS = 3500;

export function isTelegramConfigured(env = process.env) {
  const token = String(env?.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = String(env?.TELEGRAM_CHAT_ID || '').trim();
  return Boolean(token && chatId);
}

/**
 * Send a one-way message via the Telegram Bot API with a short timeout and no retries.
 * Never throws and never logs the bot token, chat ID, URL, or message text.
 */
export async function sendTelegram(
  text,
  {
    token = process.env.TELEGRAM_BOT_TOKEN,
    chatId = process.env.TELEGRAM_CHAT_ID,
    fetchImpl = globalThis.fetch,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    log = console.log
  } = {}
) {
  const cleanToken = String(token || '').trim();
  const cleanChatId = String(chatId || '').trim();
  const message = String(text || '').trim();

  if (!cleanToken || !cleanChatId || !message || typeof fetchImpl !== 'function') {
    return { sent: false, skipped: true };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl(`https://api.telegram.org/bot${cleanToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: cleanChatId,
        text: message
      }),
      signal: controller.signal
    });

    log(JSON.stringify({ service: 'telegram', ok: Boolean(res?.ok), status: res?.status ?? 0 }));
    return { sent: Boolean(res?.ok), status: res?.status ?? 0 };
  } catch (err) {
    log(
      JSON.stringify({
        service: 'telegram',
        ok: false,
        status: 0,
        error: err?.name || 'Error'
      })
    );
    return { sent: false, status: 0 };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Guard against duplicate Telegram alerts using a conditional update on `alertedAt`.
 * Fails open: database or HTTP errors are logged without secret/text data and never break callers.
 */
export async function sendAlertOnce({
  tableName,
  key,
  extraCondition = '',
  extraNames = {},
  extraValues = {},
  text,
  sendUpdate = (input) => ddb.send(new UpdateCommand(input)),
  sendTelegramImpl = sendTelegram,
  isConfigured = isTelegramConfigured(),
  now = new Date().toISOString(),
  log = console.log
} = {}) {
  if (!isConfigured || !tableName || !key || !text) {
    return { sent: false, skipped: true };
  }

  const pkName = Object.keys(key)[0];
  if (!pkName) {
    return { sent: false, skipped: true };
  }

  const baseCondition = 'attribute_exists(#alertPk) AND attribute_not_exists(alertedAt)';
  const conditionExpression = extraCondition
    ? `${baseCondition} AND (${extraCondition})`
    : baseCondition;

  try {
    await sendUpdate({
      TableName: tableName,
      Key: key,
      UpdateExpression: 'SET alertedAt = :alertedAt',
      ConditionExpression: conditionExpression,
      ExpressionAttributeNames: {
        ...extraNames,
        '#alertPk': pkName
      },
      ExpressionAttributeValues: {
        ...extraValues,
        ':alertedAt': now
      }
    });
  } catch (err) {
    if (err?.name === 'ConditionalCheckFailedException') {
      return { sent: false, duplicate: true };
    }
    log(
      JSON.stringify({
        service: 'telegram',
        ok: false,
        stage: 'dedup',
        error: err?.name || 'Error'
      })
    );
    return { sent: false, status: 0 };
  }

  return sendTelegramImpl(text);
}
