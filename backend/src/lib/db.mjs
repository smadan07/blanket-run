import crypto from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

const client = new DynamoDBClient({});
export const ddb = DynamoDBDocumentClient.from(client, {
  marshallOptions: { removeUndefinedValues: true }
});

export const TABLES = {
  POINTS: process.env.POINTS_TABLE,
  SHELTERS: process.env.SHELTERS_TABLE,
  CLAIMS: process.env.CLAIMS_TABLE,
  WEATHER: process.env.WEATHER_TABLE
};

// Unambiguous uppercase letters/digits so volunteers never confuse O/0 or I/1.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateClaimCode(length = 6) {
  const bytes = crypto.randomBytes(length);
  let code = '';
  for (let i = 0; i < length; i += 1) {
    code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return code;
}

export function hashClaimCode(code) {
  return crypto
    .createHash('sha256')
    .update(String(code).trim().toUpperCase())
    .digest('hex');
}

export function toVolunteerInitials(name) {
  if (typeof name !== 'string') return '';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '';
  return parts
    .map((part) => {
      const firstChar = Array.from(part)[0];
      return `${firstChar.toLocaleUpperCase()}.`;
    })
    .join('');
}

// Strip claimCodeHash, full volunteerName, and any internal proof metadata; expose only boolean hasProof.
export function toPublicClaim(item) {
  if (!item) return null;
  const { claimCodeHash, volunteerName, proofKey, ...publicFields } = item;
  const volunteerInitials =
    volunteerName !== undefined
      ? toVolunteerInitials(volunteerName)
      : publicFields.volunteerInitials || '';
  return {
    ...publicFields,
    hasProof: Boolean(item.hasProof),
    volunteerInitials
  };
}
