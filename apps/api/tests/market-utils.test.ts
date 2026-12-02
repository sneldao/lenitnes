import { describe, it, expect } from 'vitest';
import {
  tinybarToHbarString,
  hbarToTinybarExact,
  hashSellerApiKey,
} from '../src/services/market.js';

describe('market amount helpers', () => {
  it('formats tinybar exactly without binary floating point error', () => {
    expect(tinybarToHbarString('37000000')).toBe('0.37');
    expect(tinybarToHbarString('100000000')).toBe('1');
    expect(tinybarToHbarString('1')).toBe('0.00000001');
  });

  it('converts decimal HBAR to exact tinybar for supported demo prices', () => {
    expect(hbarToTinybarExact(0.1).toString()).toBe('10000000');
    expect(hbarToTinybarExact(0.37).toString()).toBe('37000000');
  });

  it('stores only a SHA-256 seller key hash', () => {
    expect(hashSellerApiKey('test-key')).toMatch(/^[a-f0-9]{64}$/);
    expect(hashSellerApiKey('test-key')).not.toContain('test-key');
  });
});
