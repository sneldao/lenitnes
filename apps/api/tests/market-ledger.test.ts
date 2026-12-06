// In-window: ledger revenue-split unit tests (pure logic, no network).
import { describe, expect, it } from 'vitest';
import { buildLedgerRevenue } from '../src/services/market.js';

describe('buildLedgerRevenue', () => {
  it('splits internal vs external honestly', () => {
    const revenue = buildLedgerRevenue({
      trades: 3,
      revenueTinybar: 40_000_000n,
      internalTinybar: 30_000_000n,
      externalTrades: 1,
      internalPayers: ['0.0.9137770'],
    });
    expect(revenue.revenue_hbar).toBe('0.4');
    expect(revenue.internal_hbar).toBe('0.3');
    expect(revenue.external_hbar).toBe('0.1');
    expect(revenue.external_trades).toBe(1);
    expect(revenue.internal_payers).toEqual(['0.0.9137770']);
  });

  it('clamps internal at total (never negative external)', () => {
    const revenue = buildLedgerRevenue({
      trades: 1,
      revenueTinybar: 10_000_000n,
      internalTinybar: 99_000_000n,
      externalTrades: 0,
      internalPayers: [],
    });
    expect(revenue.external_hbar).toBe('0');
  });

  it('handles an empty market', () => {
    const revenue = buildLedgerRevenue({
      trades: 0,
      revenueTinybar: 0n,
      internalTinybar: 0n,
      externalTrades: 0,
      internalPayers: [],
    });
    expect(revenue.revenue_hbar).toBe('0');
    expect(revenue.external_hbar).toBe('0');
  });
});
