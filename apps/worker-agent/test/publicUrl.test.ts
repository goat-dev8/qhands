import { describe, it, expect } from 'vitest';
import { publicUrl } from '../src/server.js';

describe('402 resource url', () => {
  it('is https behind a proxy that reports http', () => {
    expect(publicUrl('http://qhands-api.onrender.com/x402/worker/verify-document-hash', 'https')).toBe('https://qhands-api.onrender.com/x402/worker/verify-document-hash');
    expect(publicUrl('http://qhands-api.onrender.com/x402/worker/verify-document-hash')).toMatch(/^https:/);
  });
  it('stays http on localhost', () => { expect(publicUrl('http://localhost:8787/verify-document-hash')).toMatch(/^http:/); });
});
