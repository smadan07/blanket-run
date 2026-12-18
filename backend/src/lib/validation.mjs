export const URGENCY_LEVELS = ['High', 'Medium', 'Low'];

export function cleanAreaText(raw) {
  return typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';
}

export function normalizeAreaName(raw, existingAreas = []) {
  const cleaned = cleanAreaText(raw);
  if (!cleaned) return '';

  const target = cleaned.toLowerCase();
  const match = existingAreas.find(
    (area) => cleanAreaText(area).toLowerCase() === target
  );
  return match ? cleanAreaText(match) : cleaned;
}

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

export function validatePointInput(body) {
  if (!body || typeof body !== 'object') {
    return { ok: false, message: 'Invalid JSON request body.' };
  }

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const areaName = cleanAreaText(body.areaName);
  const addressHint = typeof body.addressHint === 'string' ? body.addressHint.trim() : '';
  const blanketsAvailable = body.blanketsAvailable ?? 0;
  const jacketsAvailable = body.jacketsAvailable ?? 0;

  if (name.length < 2 || name.length > 60) {
    return { ok: false, message: 'Collection point name must be 2 to 60 characters.' };
  }
  if (areaName.length < 2 || areaName.length > 40) {
    return { ok: false, message: 'Area name must be 2 to 40 characters.' };
  }
  if (addressHint.length > 80) {
    return { ok: false, message: 'Drop-off note must be 80 characters or fewer.' };
  }
  if (!isWholeNonNegative(blanketsAvailable) || !isWholeNonNegative(jacketsAvailable)) {
    return { ok: false, message: 'Stock quantities must be whole, non-negative numbers.' };
  }
  if (blanketsAvailable + jacketsAvailable === 0) {
    return { ok: false, message: 'Add at least 1 blanket or 1 jacket.' };
  }

  return {
    ok: true,
    value: {
      name,
      areaName,
      addressHint: addressHint || 'Community drop-off point',
      blanketsAvailable,
      jacketsAvailable
    }
  };
}

export function validateShelterInput(body) {
  if (!body || typeof body !== 'object') {
    return { ok: false, message: 'Invalid JSON request body.' };
  }

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const areaName = cleanAreaText(body.areaName);
  const urgency = typeof body.urgency === 'string' ? body.urgency.trim() : 'Medium';
  const notes = typeof body.notes === 'string' ? body.notes.trim() : '';
  const blanketsNeeded = body.blanketsNeeded ?? 0;
  const jacketsNeeded = body.jacketsNeeded ?? 0;

  if (name.length < 2 || name.length > 60) {
    return { ok: false, message: 'Shelter name must be 2 to 60 characters.' };
  }
  if (areaName.length < 2 || areaName.length > 40) {
    return { ok: false, message: 'Area name must be 2 to 40 characters.' };
  }
  if (!URGENCY_LEVELS.includes(urgency)) {
    return { ok: false, message: 'Urgency must be High, Medium, or Low.' };
  }
  if (notes.length > 120) {
    return { ok: false, message: 'Notes must be 120 characters or fewer.' };
  }
  if (!isWholeNonNegative(blanketsNeeded) || !isWholeNonNegative(jacketsNeeded)) {
    return { ok: false, message: 'Needed quantities must be whole, non-negative numbers.' };
  }
  if (blanketsNeeded + jacketsNeeded === 0) {
    return { ok: false, message: 'Request at least 1 blanket or 1 jacket.' };
  }

  return {
    ok: true,
    value: {
      name,
      areaName,
      urgency,
      notes: notes || 'Winter blanket & jacket request',
      blanketsNeeded,
      jacketsNeeded
    }
  };
}
