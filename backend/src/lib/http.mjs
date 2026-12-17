import crypto from 'node:crypto';

export function json(statusCode, body) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store'
    },
    body: JSON.stringify(body)
  };
}

export function parseBody(event) {
  if (!event || !event.body) {
    return {};
  }
  try {
    const raw = event.isBase64Encoded
      ? Buffer.from(event.body, 'base64').toString('utf8')
      : event.body;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return null;
  }
}

function sha256Bytes(value) {
  return crypto.createHash('sha256').update(String(value)).digest();
}

export function verifyOrganiserCode(event, body = {}) {
  const expected = (process.env.ORGANISER_CODE || '').trim();
  if (!expected) {
    return { ok: false, status: 503, message: 'Organiser actions are not configured.' };
  }

  const headers = event?.headers || {};
  const headerCode = Object.entries(headers).find(
    ([key]) => key.toLowerCase() === 'x-organiser-code'
  )?.[1];
  const provided = String(headerCode ?? body?.organiserCode ?? '').trim();

  if (!provided) {
    return { ok: false, status: 403, message: 'Organiser code is required.' };
  }

  const match = crypto.timingSafeEqual(sha256Bytes(provided), sha256Bytes(expected));
  if (!match) {
    return { ok: false, status: 403, message: 'Invalid organiser code.' };
  }

  return { ok: true };
}
