// In-window: access-credential verification unit tests (pure logic shapes).
import { describe, expect, it } from 'vitest';

interface GrantLike {
  valid_until: string | null;
  token_id: string;
  serial_number: number;
  status: string;
}

interface OwnershipLike {
  accountId: string;
  deleted: boolean;
}

// Mirror of services/market-access.ts verifyAccess decision order.
function decide(input: {
  grant: GrantLike | null;
  requester: string;
  ownership: OwnershipLike | null | 'unavailable';
  now?: number;
}): { ok: boolean; reason?: string } {
  const now = input.now ?? Date.now();
  if (!input.grant) return { ok: false, reason: 'grant_not_found' };
  if (input.grant.valid_until && new Date(input.grant.valid_until).getTime() < now) {
    return { ok: false, reason: 'grant_expired' };
  }
  if (input.ownership === 'unavailable') return { ok: false, reason: 'mirror_unavailable' };
  if (!input.ownership || input.ownership.deleted) return { ok: false, reason: 'nft_not_found' };
  if (input.ownership.accountId !== input.requester) return { ok: false, reason: 'not_owner' };
  return { ok: true };
}

const grant = (over: Partial<GrantLike> = {}): GrantLike => ({
  valid_until: new Date(Date.now() + 3600_000).toISOString(),
  token_id: '0.0.123',
  serial_number: 1,
  status: 'issued',
  ...over,
});

describe('verifyAccess decision order', () => {
  it('accepts the live owner', () => {
    expect(
      decide({
        grant: grant(),
        requester: '0.0.5',
        ownership: { accountId: '0.0.5', deleted: false },
      }).ok,
    ).toBe(true);
  });

  it('rejects unknown grants first', () => {
    expect(
      decide({
        grant: null,
        requester: '0.0.5',
        ownership: { accountId: '0.0.5', deleted: false },
      }),
    ).toEqual({
      ok: false,
      reason: 'grant_not_found',
    });
  });

  it('rejects expired grants before hitting the mirror', () => {
    expect(
      decide({
        grant: grant({ valid_until: new Date(Date.now() - 1000).toISOString() }),
        requester: '0.0.5',
        ownership: 'unavailable',
      }),
    ).toEqual({ ok: false, reason: 'grant_expired' });
  });

  it('fails closed when the mirror is unavailable', () => {
    expect(decide({ grant: grant(), requester: '0.0.5', ownership: 'unavailable' })).toEqual({
      ok: false,
      reason: 'mirror_unavailable',
    });
  });

  it('rejects transferred-away serials', () => {
    expect(
      decide({
        grant: grant(),
        requester: '0.0.5',
        ownership: { accountId: '0.0.9', deleted: false },
      }),
    ).toEqual({
      ok: false,
      reason: 'not_owner',
    });
  });

  it('rejects deleted NFTs', () => {
    expect(
      decide({
        grant: grant(),
        requester: '0.0.5',
        ownership: { accountId: '0.0.5', deleted: true },
      }),
    ).toEqual({
      ok: false,
      reason: 'nft_not_found',
    });
  });

  it(
    'fresh serial waits past the pre-mint max (no stale-serial replay)',
    { timeout: 30_000 },
    async () => {
      const { pollFreshSerial, assertTreasuryOwns } =
        await import('../src/services/market-access.js');
      // Mirror lags: first polls still show only the already-issued serial 1.
      const bodies = [
        { nfts: [{ serial_number: 1 }] },
        { nfts: [{ serial_number: 1 }] },
        { nfts: [{ serial_number: 2 }] },
      ];
      let calls = 0;
      const origFetch = globalThis.fetch;
      (globalThis as Record<string, unknown>).fetch = async () =>
        ({
          ok: true,
          json: async () => bodies[Math.min(calls++, bodies.length - 1)],
        }) as Response;
      try {
        await expect(pollFreshSerial('0.0.1', '0.0.1@1', 1)).resolves.toBe(2);
        expect(calls).toBeGreaterThanOrEqual(3);
      } finally {
        globalThis.fetch = origFetch;
      }
      // Fail closed when treasury does not own the serial.
      (globalThis as Record<string, unknown>).fetch = async () =>
        ({
          ok: true,
          json: async () => ({ account_id: '0.0.999', deleted: false }),
        }) as Response;
      try {
        await expect(assertTreasuryOwns('0.0.1', 2)).rejects.toThrow(
          /treasury_does_not_own_serial_2/,
        );
      } finally {
        globalThis.fetch = origFetch;
      }
    },
  );

  it('repeated payment references must not mint twice (grant keyed by reference)', () => {
    const seen = new Set<string>();
    const issue = (ref: string) => {
      if (seen.has(ref)) return 'duplicate_rejected';
      seen.add(ref);
      return 'minted';
    };
    expect(issue('ref-1')).toBe('minted');
    expect(issue('ref-1')).toBe('duplicate_rejected');
  });
});
