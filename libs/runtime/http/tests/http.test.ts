import { describe, expect, it } from 'vitest';
import type { FastifyRequest } from 'fastify';
import { allowList, allowed, apiSecurityHeaders, bearerMatches, fromOrigin, readCookie, requestId } from '../src';

const req = (headers: Record<string, string>): FastifyRequest => ({ headers }) as unknown as FastifyRequest;

describe('cookies', () => {
  it('reads one cookie among several and ignores malformed encoding', () => {
    expect(readCookie(req({ cookie: 'a=1; ew_session=abc%20d; b=2' }), 'ew_session')).toBe('abc d');
    expect(readCookie(req({ cookie: 'ew_session=%E0%A4%A' }), 'ew_session')).toBeUndefined();
    expect(readCookie(req({}), 'ew_session')).toBeUndefined();
  });
});

describe('address allowlists', () => {
  it('allows listed addresses and ranges, including IPv4-mapped IPv6', () => {
    const list = allowList('10.0.0.0/8, 203.0.113.7', 'TEST_IPS');
    expect(allowed(list, '10.2.3.4')).toBe(true);
    expect(allowed(list, '::ffff:203.0.113.7')).toBe(true);
    expect(allowed(list, '198.51.100.1')).toBe(false);
    expect(allowed(allowList('', 'TEST_IPS'), '198.51.100.1')).toBe(true);
    expect(() => allowList('nope', 'TEST_IPS')).toThrow(/TEST_IPS/);
  });
});

describe('security headers and origins', () => {
  it('sends HSTS only for secure deployments', () => {
    expect(apiSecurityHeaders(false)['strict-transport-security']).toBeUndefined();
    expect(apiSecurityHeaders(true)['strict-transport-security']).toContain('max-age=');
    expect(apiSecurityHeaders(false)['content-security-policy']).toContain("frame-ancestors 'none'");
  });

  it('accepts no Origin (non-browser) or the app origin, and refuses others', () => {
    expect(fromOrigin(req({}), 'https://app.example')).toBe(true);
    expect(fromOrigin(req({ origin: 'https://app.example' }), 'https://app.example')).toBe(true);
    expect(fromOrigin(req({ origin: 'https://evil.example' }), 'https://app.example')).toBe(false);
  });

  it('keeps well-formed request ids and replaces the rest', () => {
    expect(requestId('abc-12345', () => 'new')).toBe('abc-12345');
    expect(requestId('bad id\n', () => 'new')).toBe('new');
    expect(requestId(undefined, () => 'new')).toBe('new');
  });
});

describe('bearer secrets', () => {
  it('match only the exact secret', () => {
    expect(bearerMatches('Bearer s3cret-token-value', 's3cret-token-value')).toBe(true);
    expect(bearerMatches('Bearer s3cret-token-valuX', 's3cret-token-value')).toBe(false);
    expect(bearerMatches('s3cret-token-value', 's3cret-token-value')).toBe(false);
    expect(bearerMatches(undefined, 's3cret-token-value')).toBe(false);
  });
});
