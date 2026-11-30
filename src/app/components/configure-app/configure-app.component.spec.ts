import { parseHttpApiServer } from './configure-app.component';

describe('Fastcoin API server URL validation', () => {
  it('accepts HTTP(S) URLs with hostnames, including IPv6 loopback', () => {
    expect(parseHttpApiServer('http://localhost:45100')).toBe('http://localhost:45100');
    expect(parseHttpApiServer('https://example.org/api/')).toBe('https://example.org/api/');
    expect(parseHttpApiServer('http://[::1]:45100')).toBe('http://[::1]:45100');
  });

  it('rejects unsupported schemes and malformed authorities', () => {
    expect(parseHttpApiServer('ftp://example.org')).toBeNull();
    expect(parseHttpApiServer('http:///path')).toBeNull();
    expect(parseHttpApiServer('http:example.org')).toBeNull();
    expect(parseHttpApiServer('http:\\example.org')).toBeNull();
    expect(parseHttpApiServer('https://')).toBeNull();
    expect(parseHttpApiServer('not a URL')).toBeNull();
  });

  it('rejects control characters and backslashes', () => {
    expect(parseHttpApiServer('http://example.org\\path')).toBeNull();
    expect(parseHttpApiServer('http://example.org/line\nbreak')).toBeNull();
  });
});
