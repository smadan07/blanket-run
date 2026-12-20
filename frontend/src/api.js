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

export function deliverClaim(claimId, claimCode, photoUploaded = false) {
  return request(`/claims/${encodeURIComponent(claimId)}/deliver`, {
    method: 'POST',
    body: JSON.stringify(photoUploaded ? { claimCode, photoUploaded: true } : { claimCode })
  });
}

export function requestPhotoUpload(claimId, claimCode) {
  return request(`/claims/${encodeURIComponent(claimId)}/photo-upload`, {
    method: 'POST',
    body: JSON.stringify({ claimCode, contentType: 'image/jpeg' })
  });
}

export async function uploadProofToS3(presignData, jpegBlob) {
  const formData = new FormData();
  for (const [key, value] of Object.entries(presignData.fields || {})) {
    formData.append(key, value);
  }
  formData.append('file', jpegBlob, 'proof.jpg');

  const res = await fetch(presignData.url, {
    method: 'POST',
    body: formData
  });
  if (!res.ok) {
    throw new Error(`Upload failed (${res.status}).`);
  }
}

export function getClaimPhotoUrl(claimId, organiserCode) {
  return request(`/claims/${encodeURIComponent(claimId)}/photo`, {
    method: 'GET',
    headers: { 'x-organiser-code': organiserCode }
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

export function reconfirmShelter(shelterId, organiserCode) {
  return request(`/shelters/${encodeURIComponent(shelterId)}/reconfirm`, {
    method: 'POST',
    headers: { 'x-organiser-code': organiserCode },
    body: JSON.stringify({})
  });
}
