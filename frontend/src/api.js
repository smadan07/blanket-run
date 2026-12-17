const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');

async function request(path, options = {}) {
  if (!API_BASE) {
    throw new Error('VITE_API_URL is not configured yet.');
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.message || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export function fetchBoard(area = '') {
  const qs = area ? `?area=${encodeURIComponent(area)}` : '';
  return request(`/board${qs}`);
}

export function createClaim(payload) {
  return request('/claims', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function collectClaim(claimId, claimCode) {
  return request(`/claims/${encodeURIComponent(claimId)}/collect`, {
    method: 'POST',
    body: JSON.stringify({ claimCode })
  });
}

export function deliverClaim(claimId, claimCode) {
  return request(`/claims/${encodeURIComponent(claimId)}/deliver`, {
    method: 'POST',
    body: JSON.stringify({ claimCode })
  });
}

export function cancelClaim(claimId, claimCode) {
  return request(`/claims/${encodeURIComponent(claimId)}/cancel`, {
    method: 'POST',
    body: JSON.stringify({ claimCode })
  });
}

export function createPoint(payload, organiserCode) {
  return request('/points', {
    method: 'POST',
    headers: { 'x-organiser-code': organiserCode },
    body: JSON.stringify(payload)
  });
}

export function createShelter(payload, organiserCode) {
  return request('/shelters', {
    method: 'POST',
    headers: { 'x-organiser-code': organiserCode },
    body: JSON.stringify(payload)
  });
}
