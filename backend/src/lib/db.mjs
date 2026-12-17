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
  CLAIMS: process.env.CLAIMS_TABLE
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

// Strip claimCodeHash so GET /board and API responses never leak private claim codes.
export function toPublicClaim(item) {
  if (!item) return null;
  const { claimCodeHash, ...publicFields } = item;
  return publicFields;
}
