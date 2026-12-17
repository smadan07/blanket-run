export function isWholeNonNegative(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

export function validateClaimInput(body) {
  if (!body || typeof body !== 'object') {
    return { ok: false, message: 'Invalid JSON request body.' };
  }

  const pointId = typeof body.pointId === 'string' ? body.pointId.trim() : '';
  const shelterId = typeof body.shelterId === 'string' ? body.shelterId.trim() : '';
  const volunteerName = typeof body.volunteerName === 'string' ? body.volunteerName.trim() : '';
  const blankets = body.blankets ?? 0;
  const jackets = body.jackets ?? 0;

  if (!pointId || !shelterId) {
    return { ok: false, message: 'Both pointId and shelterId are required.' };
  }

  if (!volunteerName || volunteerName.length > 40) {
    return { ok: false, message: 'Volunteer name must be between 1 and 40 characters.' };
  }

  if (!isWholeNonNegative(blankets) || !isWholeNonNegative(jackets)) {
    return { ok: false, message: 'Quantities must be whole, non-negative numbers.' };
  }

  if (blankets + jackets === 0) {
    return { ok: false, message: 'Claim at least 1 blanket or 1 jacket.' };
  }

  return {
    ok: true,
    value: { pointId, shelterId, volunteerName, blankets, jackets }
  };
}

export function validateClaimCode(body) {
  if (!body || typeof body !== 'object') {
    return { ok: false, message: 'Invalid JSON request body.' };
  }
  const claimCode = typeof body.claimCode === 'string' ? body.claimCode.trim().toUpperCase() : '';
  if (!claimCode) {
    return { ok: false, message: 'Your private claim code is required.' };
  }
  return { ok: true, claimCode };
}
