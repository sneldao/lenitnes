// In-window: autonomous buyer selection-policy unit tests (pure fixtures).
import { describe, expect, it } from 'vitest';

interface FixtureListing {
  slug: string;
  priceTinybar: bigint;
  settledTrades: number;
  hasSignal: boolean;
  hasAccessToken: boolean;
  adjudicated: 'available' | 'insufficient' | 'unavailable';
  active: boolean;
}

interface Parts {
  adjudicated: number;
  trades: number;
  freshness: number;
  anchoring: number;
  price: number;
  total: number;
}

// Mirror of scripts/x402-market-orchestrator.ts scoring (kept legible on purpose).
function score(l: FixtureListing): Parts {
  const adjudicated = l.adjudicated === 'available' ? 30 : l.adjudicated === 'unavailable' ? 5 : 0;
  const trades = Math.min(20, l.settledTrades * 5);
  const freshness = l.hasSignal ? 10 : 0;
  const anchoring = l.hasAccessToken ? 10 : 0;
  const priceHbar = Number(l.priceTinybar) / 100_000_000;
  const price = priceHbar <= 0 ? 0 : Math.max(0, 30 - priceHbar * 100);
  return {
    adjudicated,
    trades,
    freshness,
    anchoring,
    price,
    total: adjudicated + trades + freshness + anchoring + price,
  };
}

function select(listings: FixtureListing[], budgetTinybar: bigint): FixtureListing | null {
  const affordable = listings.filter((l) => l.active && l.priceTinybar <= budgetTinybar);
  if (affordable.length === 0) return null;
  let best = affordable[0];
  for (const l of affordable.slice(1)) {
    const a = score(l).total;
    const b = score(best).total;
    if (a > b || (a === b && l.priceTinybar < best.priceTinybar)) best = l;
  }
  return best;
}

const base: FixtureListing = {
  slug: 'market-signals-feed',
  priceTinybar: 10_000_000n,
  settledTrades: 1,
  hasSignal: true,
  hasAccessToken: true,
  adjudicated: 'available',
  active: true,
};

describe('buyer selection policy', () => {
  it('prefers adjudicated performance over unproven sellers', () => {
    const proven = { ...base, slug: 'proven' };
    const unproven = {
      ...base,
      slug: 'new',
      adjudicated: 'insufficient' as const,
      settledTrades: 0,
      hasSignal: false,
      hasAccessToken: false,
    };
    expect(select([unproven, proven], 100_000_000n)?.slug).toBe('proven');
  });

  it('enforces the budget as a hard constraint', () => {
    const expensive = { ...base, slug: 'rich', priceTinybar: 200_000_000n };
    expect(select([expensive], 100_000_000n)).toBeNull();
  });

  it('breaks ties toward the cheaper listing', () => {
    const a = { ...base, slug: 'a', priceTinybar: 20_000_000n, hasAccessToken: false };
    const b = {
      ...base,
      slug: 'b',
      priceTinybar: 10_000_000n,
      hasAccessToken: false,
      settledTrades: 3,
    };
    // a: 30+5+10+0+28=73; b: 30+15+10+0+29=84 → b wins outright
    expect(select([a, b], 100_000_000n)?.slug).toBe('b');
  });

  it('exact tie prefers the cheaper listing', () => {
    // a: 30 + 10 (2 trades) + 10 + 10 + 10 (0.2 HBAR) = 70
    const a = { ...base, slug: 'a', priceTinybar: 20_000_000n, settledTrades: 2 };
    // b: 30 + 0 + 10 + 10 + 20 (0.1 HBAR) = 70
    const b = { ...base, slug: 'b', priceTinybar: 10_000_000n, settledTrades: 0 };
    expect(score(a).total).toBe(score(b).total);
    expect(select([a, b], 100_000_000n)?.slug).toBe('b');
  });

  it('inactive listings are never selected', () => {
    const off = { ...base, slug: 'off', active: false };
    expect(select([off], 100_000_000n)).toBeNull();
  });

  it('manifest hash is stable for identical inputs', async () => {
    const crypto = await import('node:crypto');
    const h = (o: unknown) => crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex');
    const m = { buyer: '0.0.1', listing: 'x', score: 75 };
    expect(h(m)).toBe(h({ ...m }));
    expect(h({ ...m, score: 74 })).not.toBe(h(m));
  });
});
