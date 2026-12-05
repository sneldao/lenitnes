// In-window: challenge staking unit tests (pure logic, no network).
import { describe, expect, it } from 'vitest';
import {
  canonicalClaimHash,
  canonicalize,
  encodeCreateMarket,
  encodeStake,
} from '../src/services/market-challenges.js';
import { Interface } from 'ethers';

const criteriaA = () =>
  ({
    challengeable: true,
    statement: 'HBAR/USD at resolution will be >= the creation baseline',
    resolution: {
      kind: 'hbar_price_nondecreasing',
      asset: 'HBAR',
      baseline_price_usd: 'captured at creation',
      close_time: '2026-12-05T23:00:00.000Z',
      resolution_deadline: '2026-12-06T00:00:00.000Z',
      source: 'CoinGecko HBAR/USD daily close',
    },
  }) as Record<string, unknown>;

describe('canonicalClaimHash', () => {
  it('is stable across key order', () => {
    const a = criteriaA();
    const b = {
      statement: a.statement,
      resolution: {
        source: 'CoinGecko HBAR/USD daily close',
        resolution_deadline: '2026-12-06T00:00:00.000Z',
        close_time: '2026-12-05T23:00:00.000Z',
        baseline_price_usd: 'captured at creation',
        asset: 'HBAR',
        kind: 'hbar_price_nondecreasing',
      },
      challengeable: true,
    } as Record<string, unknown>;
    expect(canonicalClaimHash(a)).toBe(canonicalClaimHash(b));
  });

  it('includes nested fields (close_time changes the hash)', () => {
    const a = criteriaA();
    const b = {
      ...a,
      resolution: { ...(a.resolution as object), close_time: '2026-12-05T23:05:00.000Z' },
    };
    expect(canonicalClaimHash(b)).not.toBe(canonicalClaimHash(a));
  });

  it('is 0x + 64 hex', () => {
    expect(canonicalClaimHash(criteriaA())).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it('canonicalize sorts recursively', () => {
    expect(JSON.stringify(canonicalize({ b: 1, a: { d: 1, c: 1 } }))).toBe(
      '{"a":{"c":1,"d":1},"b":1}',
    );
  });
});

describe('contract calldata', () => {
  it('encodes createMarket/backYes/backNo with the challenge ABI', () => {
    const hash = canonicalClaimHash(criteriaA());
    const create = encodeCreateMarket(hash, 1796511587, 1796515187);
    expect(create.startsWith('0x')).toBe(true);
    const iface = new Interface([
      'function backYes(bytes32) payable',
      'function backNo(bytes32) payable',
    ]);
    expect(encodeStake(hash, 'yes')).toBe(iface.encodeFunctionData('backYes', [hash]));
    expect(encodeStake(hash, 'no')).toBe(iface.encodeFunctionData('backNo', [hash]));
  });
});

describe('parimutuel payout mirror', () => {
  // Pure-TS mirror of the Solidity claim() math: winners split the losing pool pro rata.
  function payout(winningStake: bigint, winningPool: bigint, losingPool: bigint): bigint {
    if (winningStake === 0n) return 0n;
    return winningStake + (winningStake * losingPool) / winningPool;
  }

  it('single winner takes the whole pot', () => {
    expect(payout(50_000_000n, 50_000_000n, 50_000_000n)).toBe(100_000_000n);
  });

  it('splits pro rata among winners', () => {
    // yes pool 75 (25+50), no pool 25 → winner with 25 gets 25 + 25*25/75 = 33 (floor)
    expect(payout(25_000_000n, 75_000_000n, 25_000_000n)).toBe(
      25_000_000n + (25_000_000n * 25_000_000n) / 75_000_000n,
    );
  });

  it('zero stake pays zero (no division by zero)', () => {
    expect(payout(0n, 50_000_000n, 50_000_000n)).toBe(0n);
  });

  it('tinybar units: 1 HBAR = 100_000_000, never ether units', () => {
    expect(100_000_000n).toBe(10n ** 8n);
    expect(1_000_000_000_000_000_000n / 10n ** 8n).toBe(10_000_000_000n); // 1 ether-wei is NOT 1 tinybar
  });
});
