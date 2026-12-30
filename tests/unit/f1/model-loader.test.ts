import { describe, expect, it } from 'vitest';

import { isValidGlbBuffer } from '../../../src/lib/model-loader';

describe('isValidGlbBuffer', () => {
  it('accepts a binary buffer beginning with the glTF magic header', () => {
    const bytes = new Uint8Array(16);
    bytes[0] = 0x67; // g
    bytes[1] = 0x6c; // l
    bytes[2] = 0x54; // T
    bytes[3] = 0x46; // F
    expect(isValidGlbBuffer(bytes.buffer)).toBe(true);
  });

  it('rejects HTML SPA fallback payloads and truncated buffers', () => {
    const html = new TextEncoder().encode('<!doctype html><html></html>').buffer;
    expect(isValidGlbBuffer(html)).toBe(false);
    expect(isValidGlbBuffer(new ArrayBuffer(8))).toBe(false);
    expect(isValidGlbBuffer(null)).toBe(false);
  });
});
