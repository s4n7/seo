import { describe, it, expect } from 'vitest';
import { isPrivateIPv4, isPrivateIPv6, isPrivateIp, parseAndValidateUrl, SsrfError } from '@/lib/security/ssrf';

describe('SSRF protection — URL validation (spec §16)', () => {
  it('allows public http/https URLs', () => {
    expect(() => parseAndValidateUrl('https://example.com/page')).not.toThrow();
    expect(parseAndValidateUrl('https://example.com:443/x').origin).toBe('https://example.com');
  });

  it('rejects non-http schemes', () => {
    for (const url of ['file:///etc/passwd', 'ftp://example.com', 'gopher://example.com', 'javascript:alert(1)']) {
      expect(() => parseAndValidateUrl(url)).toThrow(SsrfError);
    }
  });

  it('rejects localhost and internal hostnames', () => {
    for (const host of ['http://localhost/', 'http://localhost.localdomain/', 'http://app.localhost/', 'http://service.internal/', 'http://metadata.google.internal/']) {
      expect(() => parseAndValidateUrl(host)).toThrow(SsrfError);
    }
  });

  it('rejects disallowed ports', () => {
    expect(() => parseAndValidateUrl('http://example.com:8080/')).toThrow(SsrfError);
    expect(() => parseAndValidateUrl('http://example.com:22/')).toThrow(SsrfError);
    expect(() => parseAndValidateUrl('http://example.com:80/')).not.toThrow();
    expect(() => parseAndValidateUrl('https://example.com:443/')).not.toThrow();
  });

  it('rejects private IPv4 literals (all reserved ranges)', () => {
    const blocked = [
      'http://127.0.0.1/', 'http://10.0.0.1/', 'http://192.168.1.1/', 'http://172.16.0.1/',
      'http://169.254.169.254/', // cloud metadata
      'http://0.0.0.0/', 'http://100.64.1.1/', 'http://192.0.2.1/', 'http://198.51.100.1/',
      'http://203.0.113.1/', 'http://224.0.0.1/', 'http://240.0.0.1/', 'http://198.18.0.1/',
    ];
    for (const url of blocked) {
      expect(() => parseAndValidateUrl(url)).toThrow(SsrfError);
    }
  });

  it('rejects private IPv6 literals incl. mapped v4', () => {
    expect(isPrivateIp('::1')).toBe(true);
    expect(isPrivateIp('fc00::1')).toBe(true);
    expect(isPrivateIp('fd12:3456::1')).toBe(true);
    expect(isPrivateIp('fe80::1')).toBe(true);
    expect(isPrivateIp('::ffff:169.254.169.254')).toBe(true);
    expect(isPrivateIp('2607:f8b0:4005:80a::200e')).toBe(false);
  });

  it('allows public IPs', () => {
    expect(isPrivateIp('8.8.8.8')).toBe(false);
    expect(isPrivateIp('1.1.1.1')).toBe(false);
    expect(isPrivateIp('2606:4700:4700::1111')).toBe(false);
  });

  it('helper functions handle malformed input safely', () => {
    expect(isPrivateIp('not-an-ip')).toBe(true); // treat malformed as blocked
    expect(isPrivateIPv4('999.999.999.999')).toBe(true);
    expect(isPrivateIPv6('zz')).toBe(false);
  });

  it('rejects invalid URLs', () => {
    expect(() => parseAndValidateUrl('not a url')).toThrow(SsrfError);
    expect(() => parseAndValidateUrl('')).toThrow(SsrfError);
  });
});

describe('SSRF — private IP range internals', () => {
  it('classifies the full private v4 space', () => {
    expect(isPrivateIPv4('10.255.255.255')).toBe(true);
    expect(isPrivateIPv4('172.31.255.255')).toBe(true);
    expect(isPrivateIPv4('172.32.0.1')).toBe(false);
    expect(isPrivateIPv4('192.168.0.0')).toBe(true);
    expect(isPrivateIPv4('192.169.0.1')).toBe(false);
  });
});
