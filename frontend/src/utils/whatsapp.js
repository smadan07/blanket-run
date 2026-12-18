export function buildWhatsAppUrl(message) {
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}

export function buildShelterShareUrl(shelter, appUrl) {
  const urgency = shelter.urgency || 'Medium';
  const msg =
    `Blanket Run need: ${shelter.name} (${shelter.areaName}) — ${urgency} urgency. ` +
    `Still needed: ${shelter.blanketsNeeded} blankets, ${shelter.jacketsNeeded} jackets. ` +
    `Help claim a run: ${appUrl}`;
  return buildWhatsAppUrl(msg);
}

export function buildPickupShareUrl(claim, timeLeft) {
  const timing = timeLeft ? `Time left: ${timeLeft}.` : `Status: ${claim.status}.`;
  const msg =
    `Blanket Run pickup: ${claim.blankets} blankets, ${claim.jackets} jackets ` +
    `from ${claim.pointName} to ${claim.shelterName} (${claim.areaName}). ` +
    timing;
  return buildWhatsAppUrl(msg);
}
