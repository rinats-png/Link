import { describe, expect, it } from 'vitest';
import type { IncomingMessage } from 'node:http';
import { refusalReason } from '../server/security';

const req = (headers: Record<string, string>) => ({ headers, socket: { remoteAddress: '127.0.0.1' } }) as unknown as IncomingMessage;
const strict = { checkOrigin: true };

describe('request guard', () => {
  it('accepts local tools without browser headers', () => {
    expect(refusalReason(req({ host: '127.0.0.1:4517' }), strict)).toBeNull();
    expect(refusalReason(req({ host: 'localhost:4517' }), strict)).toBeNull();
  });
  it('accepts our own page', () => {
    expect(refusalReason(req({ host: 'localhost:5173', origin: 'http://localhost:5173', 'sec-fetch-site': 'same-origin' }), strict)).toBeNull();
  });
  it('accepts our own page behind the dev proxy', () => {
    const viaProxy = { host: '127.0.0.1:4517', 'x-forwarded-host': 'localhost:5173', origin: 'http://localhost:5173' };
    expect(refusalReason(req(viaProxy), strict)).toBeNull();
    expect(refusalReason(req({ ...viaProxy, origin: 'https://evil.example' }), strict)).not.toBeNull();
    expect(refusalReason(req({ ...viaProxy, 'x-forwarded-host': 'evil.example', origin: 'https://evil.example' }), strict)).not.toBeNull();
  });
  it('rejects sandboxed cards (null origin)', () => {
    expect(refusalReason(req({ host: 'localhost:4517', origin: 'null' }), strict)).not.toBeNull();
  });
  it('rejects simple cross-site requests that skip the preflight', () => {
    expect(refusalReason(req({ host: 'localhost:4517', 'sec-fetch-site': 'cross-site' }), strict)).not.toBeNull();
    expect(refusalReason(req({ host: 'localhost:4517', 'sec-fetch-site': 'same-site' }), strict)).not.toBeNull();
  });
  it('rejects other websites', () => {
    expect(refusalReason(req({ host: 'localhost:4517', origin: 'https://evil.example' }), strict)).not.toBeNull();
  });
  it('rejects DNS rebinding (foreign host header)', () => {
    expect(refusalReason(req({ host: 'evil.example:4517' }), strict)).not.toBeNull();
    expect(refusalReason(req({ host: 'evil.example:4517' }), { checkOrigin: false })).not.toBeNull();
  });
  it('lets cards load their own files', () => {
    expect(refusalReason(req({ host: 'localhost:4517', 'sec-fetch-site': 'cross-site' }), { checkOrigin: false })).toBeNull();
  });
});
