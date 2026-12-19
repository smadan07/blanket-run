import test from 'node:test';
import assert from 'node:assert/strict';
import { computeScaledDimensions, MAX_PROOF_BYTES } from '../src/utils/image.js';

test('MAX_PROOF_BYTES is capped at 1.5 MB (1,500,000 bytes)', () => {
  assert.equal(MAX_PROOF_BYTES, 1_500_000);
});

test('computeScaledDimensions preserves smaller images and scales down large images proportionally', () => {
  assert.deepEqual(computeScaledDimensions(800, 600, 1280), { width: 800, height: 600 });
  assert.deepEqual(computeScaledDimensions(2560, 1280, 1280), { width: 1280, height: 640 });
  assert.deepEqual(computeScaledDimensions(1500, 3000, 1280), { width: 640, height: 1280 });
  assert.throws(() => computeScaledDimensions(0, 500), /Invalid image dimensions/);
});
