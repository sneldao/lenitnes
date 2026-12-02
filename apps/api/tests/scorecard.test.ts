import { describe, it, expect, beforeEach, vi } from 'vitest';
import { science, overall, recentCalls } from '../src/services/scorecard.js';
import type { ScorecardOverall } from '../src/services/scorecard.js';

const { mockQuery } = vi.hoisted(() => ({ mockQuery: vi.fn() }));

vi.mock('../src/db/pool.js', () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  withTransaction: vi.fn(),
  pool: { query: mockQuery, end: vi.fn() },
}));

interface QueryCall {
  sql: string;
  params?: unknown[];
}

interface RowSet {
  rows: unknown[];
}

function queryCall(rowSet: RowSet | unknown[]): () => QueryCall {
  return () => {
    if (Array.isArray(rowSet)) {
      return { sql: '', params: [], ...rowSet } as unknown as QueryCall;
    }
    return { sql: '', params: [] } as unknown as QueryCall;
  };
}

describe('scorecard.overall — empty DB', () => {
  beforeEach(() => {
    mockQuery.mockReset();
    // Seven queries in parallel:
    //   1. countsQuery
    //   2. outcomesQuery
    //   3. bySignalTypeQuery
    //   4. byWatchlistQuery
    //   5. byConvictionBandQuery (rows hydrated by service into 6 bands)
    //   6. recentCallsQuery
    //   7. proofCoverageQuery
    mockQuery
      .mockResolvedValueOnce({
        rows: [{ total_signals: '0', total_trades: '0', closed_trades: '0' }],
        rowCount: 1,
      })
      .mockResolvedValueOnce({
        rows: [
          {
            total: '0',
            hits: '0',
            hit_ratio: null,
            cumulative_pnl: '0',
            sharpe: '0',
            max_drawdown: '0',
          },
        ],
        rowCount: 1,
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [{ total: '0', with_hedera: '0' }], rowCount: 1 });
  });

  it('returns zeroed metrics for an empty DB', async () => {
    const result = await overall();
    expect(result.totalSignals).toBe(0);
    expect(result.totalTrades).toBe(0);
    expect(result.hitRatio).toBe(0);
    expect(result.cumulativePnlUsd).toBe(0);
    expect(result.sharpe).toBe(0);
    expect(result.maxDrawdownUsd).toBe(0);
    expect(result.bySignalType).toEqual([]);
    expect(result.byWatchlist).toEqual([]);
    expect(result.recentCalls).toEqual([]);
    expect(result.generatedAt).toBeTruthy();
  });
});

describe('scorecard.overall — with signals + trades', () => {
  beforeEach(() => {
    mockQuery.mockReset();
    mockQuery
      .mockResolvedValueOnce({
        rows: [{ total_signals: '7', total_trades: '4', closed_trades: '2' }],
        rowCount: 1,
      })
      .mockResolvedValueOnce({
        rows: [
          {
            total: '5',
            hits: '3',
            hit_ratio: '0.6',
            cumulative_pnl: '123.45',
            sharpe: '1.2',
            max_drawdown: '50',
          },
        ],
        rowCount: 1,
      })
      .mockResolvedValueOnce({
        rows: [
          {
            detector_type: 'emergency_patch',
            total: '3',
            with_t1d: '3',
            hits: '2',
            avg_t1h_pct: null,
            avg_t1d_pct: null,
            avg_t7d_pct: null,
          },
          {
            detector_type: 'security_critical_patch',
            total: '2',
            with_t1d: '2',
            hits: '1',
            avg_t1h_pct: null,
            avg_t1d_pct: null,
            avg_t7d_pct: null,
          },
        ],
        rowCount: 2,
      })
      .mockResolvedValueOnce({
        rows: [
          {
            monitor_id: 'm-1',
            url: 'https://github.com/zcash/halo2',
            total: '3',
            with_t1d: '3',
            hits: '2',
          },
          { monitor_id: 'm-2', url: 'https://example.com', total: '2', with_t1d: '2', hits: '1' },
        ],
        rowCount: 2,
      })
      // byConvictionBandQuery — empty result; service hydrates the 6 bands
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({
        rows: [
          {
            signal_id: 'sig-1',
            detected_at: '2026-06-17T20:00:00.000Z',
            monitor_url: 'https://github.com/zcash/halo2',
            domain: 'code',
            conviction: 85,
            thesis: 'Critical soundness fix',
            recommended_action: 'long',
            trade_tx_hash: '0xpapabc',
            outcomes: { t1h: 0.5, t1d: 2.1, t7d: 5.3 },
            detector_types: ['emergency_patch', 'security_critical_patch'],
            hedera_hcs_message_id: '0.0.4827192@168.61.34.12',
            evaluation_mode: 'live',
            event_kind: null,
            event_at: null,
            event_lead_days: null,
            event_match_status: null,
          },
        ],
        rowCount: 1,
      })
      .mockResolvedValueOnce({ rows: [{ total: '7', with_hedera: '3' }], rowCount: 1 });
  });

  it('returns the metrics with the right types', async () => {
    const result = await overall();
    expect(result.totalSignals).toBe(7);
    expect(result.totalTrades).toBe(4);
    expect(result.hitRatio).toBeCloseTo(0.6);
    expect(result.cumulativePnlUsd).toBeCloseTo(123.45);
    expect(result.sharpe).toBeCloseTo(1.2);
    expect(result.maxDrawdownUsd).toBe(50);
  });

  it('returns bySignalType with hitRatio computed', async () => {
    const result = await overall();
    expect(result.bySignalType).toHaveLength(2);
    expect(result.bySignalType[0]).toEqual({
      detectorType: 'emergency_patch',
      total: 3,
      withT1d: 3,
      hits: 2,
      hitRatio: 2 / 3,
      avgT1hPct: null,
      avgT1dPct: null,
      avgT7dPct: null,
    });
    expect(result.bySignalType[1]).toEqual({
      detectorType: 'security_critical_patch',
      total: 2,
      withT1d: 2,
      hits: 1,
      hitRatio: 0.5,
      avgT1hPct: null,
      avgT1dPct: null,
      avgT7dPct: null,
    });
  });

  it('returns byConvictionBand with all 6 bands hydrated', async () => {
    const result = await overall();
    expect(result.byConvictionBand).toHaveLength(6);
    expect(result.byConvictionBand.map((b) => b.label)).toEqual([
      '0-29',
      '30-49',
      '50-69',
      '70-79',
      '80-89',
      '90-100',
    ]);
  });

  it('returns byWatchlist', async () => {
    const result = await overall();
    expect(result.byWatchlist).toHaveLength(2);
    expect(result.byWatchlist[0]?.url).toBe('https://github.com/zcash/halo2');
    expect(result.byWatchlist[0]?.hitRatio).toBeCloseTo(2 / 3);
  });

  it('returns recentCalls with outcomes map', async () => {
    const result = await overall();
    expect(result.recentCalls).toHaveLength(1);
    expect(result.recentCalls[0]).toMatchObject({
      signalId: 'sig-1',
      conviction: 85,
      thesis: 'Critical soundness fix',
      recommendedAction: 'long',
      tradeTxHash: '0xpapabc',
      outcomes: { t1h: 0.5, t1d: 2.1, t7d: 5.3 },
      detectorTypes: ['emergency_patch', 'security_critical_patch'],
      domain: 'code',
    });
  });
});

describe('scorecard.science — action-scoped cohorts', () => {
  beforeEach(() => {
    mockQuery.mockReset();
    mockQuery
      .mockResolvedValueOnce({
        rows: [
          {
            evaluation_mode: 'live',
            total_signals: 6,
            total_alerts: 2,
            total_investigations: 3,
            total_noise: 1,
            confirmed_events: 1,
            avg_lead_days: 41,
            max_lead_days: 41,
          },
          {
            evaluation_mode: 'replay',
            total_signals: 1,
            total_alerts: 1,
            total_investigations: 0,
            total_noise: 0,
            confirmed_events: 1,
            avg_lead_days: 413,
            max_lead_days: 413,
          },
        ],
        rowCount: 2,
      })
      .mockResolvedValueOnce({
        rows: [
          {
            signal_id: 'science-live-1',
            detected_at: '2026-08-16T10:00:00.000Z',
            monitor_url: 'https://github.com/afni/afni',
            evaluation_mode: 'live',
            action: 'alert',
            conviction: 82,
            thesis: 'Method fix requires review',
            primary_detector: 'method_fix',
            event_kind: 'correction',
            event_at: '2026-09-26T10:00:00.000Z',
            event_source: 'curated-ledger',
            event_source_url: 'https://example.test/event/1',
            event_match_status: 'confirmed',
            lead_days: 41,
          },
        ],
        rowCount: 1,
      });
  });

  it('counts only alert actions and keeps replay metrics separate', async () => {
    const result = await science(1, 10);
    expect(result.totalAlerts).toBe(2);
    expect(result.confirmedEvents).toBe(1);
    expect(result.precision).toBe(0.5);
    expect(result.cohorts.live.totalInvestigations).toBe(3);
    expect(result.cohorts.replay.confirmedEvents).toBe(1);
    expect(result.alerts[0]).toMatchObject({
      signalId: 'science-live-1',
      evaluationMode: 'live',
      eventMatchStatus: 'confirmed',
      eventSourceUrl: 'https://example.test/event/1',
    });
  });

  it('uses pagination parameters for the alert listing query', async () => {
    await science(3, 10);
    expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining('LIMIT $1 OFFSET $2'), [10, 20]);
  });
});

describe('scorecard.recentCalls', () => {
  beforeEach(() => {
    mockQuery.mockReset();
  });

  it('queries with the requested limit and canonical display fields', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    await recentCalls(5);
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringMatching(
<<<<<<< HEAD
        /COALESCE\(s\.asset, m\.asset_mapping->>'coingeckoId'\)[\s\S]*END AS outcome_status[\s\S]*LEFT JOIN LATERAL[\s\S]*ORDER BY s\.detected_at DESC[\s\S]*LIMIT \$1/s,
=======
        /COALESCE\(s\.asset, m\.asset_mapping->>'coingeckoId'\)[\s\S]*outcome_status[\s\S]*LEFT JOIN LATERAL[\s\S]*ORDER BY created_at DESC/s,
>>>>>>> origin/main
      ),
      [5],
    );
  });

  it('maps asset and explicit outcome status from the API row', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          signal_id: 'sig-1',
          detected_at: '2026-08-20T10:00:00.000Z',
          monitor_url: 'https://github.com/bitcoin/bitcoin/releases',
          asset: 'bitcoin',
          domain: 'code',
          conviction: 84,
          thesis: 'Consensus change',
          recommended_action: 'long',
          trade_tx_hash: '0xpap-demo',
          outcomes: { t1h: null, t1d: 1.2, t7d: null },
          detector_types: ['protocol_upgrade'],
          hedera_hcs_message_id: '0.0.123@1.2.3',
          evaluation_mode: 'live',
          event_kind: null,
          event_at: null,
          event_lead_days: null,
          event_match_status: null,
          outcome_status: 'hit',
        },
      ],
      rowCount: 1,
    });

    const result = await recentCalls(1);
    expect(result[0]).toMatchObject({
      asset: 'bitcoin',
      outcomeStatus: 'hit',
      tradeTxHash: '0xpap-demo',
    });
  });

  it('defaults to 20 when called without a limit', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    await recentCalls();
    expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining('LIMIT $1'), [20]);
  });
});

describe('ScorecardOverall shape', () => {
  it('contains the expected top-level fields', () => {
    const sample: ScorecardOverall = {
      totalSignals: 0,
      totalTrades: 0,
      hitRatio: 0,
      cumulativePnlUsd: 0,
      sharpe: 0,
      maxDrawdownUsd: 0,
      bySignalType: [],
      byWatchlist: [],
      recentCalls: [],
      generatedAt: '2026-06-17T20:00:00.000Z',
    };
    expect(Object.keys(sample).sort()).toEqual(
      [
        'bySignalType',
        'byWatchlist',
        'cumulativePnlUsd',
        'generatedAt',
        'hitRatio',
        'maxDrawdownUsd',
        'recentCalls',
        'sharpe',
        'totalSignals',
        'totalTrades',
      ].sort(),
    );
  });
});
