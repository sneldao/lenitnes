// Thin client for the LENITNES backend API.
//
// Boundary contract: every value that crosses this module is camelCase.
// The API still speaks snake_case for backward compatibility with the
// proof URLs and the seed:demo output, but the UI never sees the raw
// shape. New code must consume the exported types (Signal, Monitor,
// Scorecard, etc.) and never type-cast snake_case fields directly.
//
// Domain values on the wire are the INTERNAL vocabulary ('code' |
// 'science'); the display labels '[markets]' / '[research]' come from
// `@/lib/domain`. URL params accept markets|research plus legacy
// code|science|bio aliases.

import type { Monitor as ApiMonitor, MonitorStatus, OrderStatus } from '@lenitnes/types';

const BASE = process.env.NEXT_PUBLIC_API_URL || '/api';

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    cache: process.env.NODE_ENV === 'development' ? 'no-store' : 'default',
  });
  if (res.status === 401) {
    throw new Error('session_expired');
  }
  if (!res.ok) throw new Error(`API ${res.status}: ${await res.text()}`);
  return res.json() as Promise<T>;
}

// ── Snake → camel helpers ─────────────────────────────────────

function toCamel<T = unknown>(value: unknown): T {
  if (Array.isArray(value)) return value.map((v) => toCamel(v)) as unknown as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const ck = k.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
      out[ck] = toCamel(v);
    }
    return out as T;
  }
  return value as T;
}

async function reqCamel<T>(path: string, init?: RequestInit): Promise<T> {
  const raw = await req<unknown>(path, init);
  return toCamel<T>(raw);
}

async function reqCamelWithStatus<T>(
  path: string,
  init?: RequestInit,
): Promise<{ data: T; status: number }> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    cache: process.env.NODE_ENV === 'development' ? 'no-store' : 'default',
  });
  if (res.status === 401) throw new Error('session_expired');
  if (!res.ok && res.status !== 202) throw new Error(`API ${res.status}: ${await res.text()}`);
  const raw = (await res.json()) as unknown;
  return { data: toCamel<T>(raw), status: res.status };
}

// ── Domain types (camelCase, UI-facing) ───────────────────────

export interface OutcomeWindow {
  asset: string;
  windowSeconds: number;
  // pg numeric columns are serialized as ::text by the API to avoid
  // float precision loss, so price/pct fields arrive as strings.
  priceAtSignal: string;
  priceAfter: string;
  pctChange: string;
  direction: 'up' | 'down' | 'flat';
}

export interface DetectorClassification {
  detectorType: string;
  score: number;
  confidence: number;
  label: string;
}

export interface VerificationCheck {
  name: string;
  ok: boolean;
  detail: string;
}

export interface LiteratureRef {
  title: string;
  doi?: string | null;
  primary_id?: string | null;
  year?: string | null;
  source?: string | null;
}

export interface AgentScore {
  conviction: number;
  thesis: string;
  recommendedAction: 'long' | 'short' | 'none' | 'alert' | 'investigate';
  confidenceBand: 'low' | 'mid' | 'high';
  rubricVersion: string;
  createdAt: string;
  /**
   * The agent's first-person dispatch anchored on Hedera HCS via
   * hedera-agent-kit. v2+ scores carry this; legacy v1 rows fall
   * back to "[legacy v1] <thesis>".
   */
  hcsDispatch: string;
  /**
   * Whether the agent requested a dedicated HCS topic for this
   * signal. Only granted at conviction ≥ 90.
   */
  proofAction: 'standard' | 'dedicated_topic';
  /** [science] — corroborating literature rows cited by the rubric v6 agent. */
  literature?: LiteratureRef[];
}

export interface AssetMapping {
  coingeckoId?: string;
  tokenizedStock?: string;
  direction?: 'long' | 'short' | 'both';
}

export interface Monitor {
  id: string;
  url: string;
  conditionText: string;
  frequencySeconds: number;
  status: MonitorStatus;
  screenshotsEnabled: boolean;
  isPublic: boolean;
  confidenceThreshold: number;
  lastCheckAt: string | null;
  lastSeenCommitHash: string | null;
  assetMapping: AssetMapping;
  createdAt: string;
  domain?: 'code' | 'science';
}

export interface Order {
  id: string;
  signalId: string;
  status: OrderStatus;
  chain: string | null;
  chainTxHash: string | null;
  placedAt: string | null;
  cancelledAt: string | null;
  orderParams: Record<string, unknown>;
}

export interface Signal {
  id: string;
  monitorId: string;
  detectedAt: string;
  hederaTxId: string | null;
  /** Topic ID minted by the agent's dedicated_topic proof_action. */
  hederaDedicatedTopicId: string | null;
  ipfsCid: string | null;
  evidenceText: string | null;
  screenshotUrls: string[];
  conditionSummary: string | null;
  isHeartbeat: boolean;
  arbTxHash: string | null;
  ordersCount: number;
}

export interface SignalDetail extends Signal {
  monitor: Pick<Monitor, 'id' | 'url' | 'conditionText'> | null;
  orders: Order[];
  publicShareToken?: string;
  evidenceHash: string | null;
  verificationChecklist?: VerificationCheck[];
  proof: { ipfsUrl: string | null; hashscanUrl: string | null };
  classifications: DetectorClassification[];
  outcomes: OutcomeWindow[];
  agentScore: AgentScore | null;
  signalSource?: SignalSource;
  /** Assembled evidence path (P1): null when none has been derived. */
  path?: EvidencePath | null;
}

export interface EvidencePath {
  pathHash: string;
  nodes: Array<Record<string, unknown>>;
  edges: Array<Record<string, unknown>>;
  commitment: { anchored: boolean; hederaTxId: string | null } | null;
}

// ── Scorecard (public, the credibility surface) ───────────────

export interface OutcomePill {
  t1h: number | null;
  t1d: number | null;
  t7d: number | null;
}

export interface RecentCallEvent {
  kind: string;
  at: string | null;
  leadDays: number | null;
  matchStatus: 'unreviewed' | 'candidate' | 'confirmed' | 'rejected' | null;
}

export type RecentCallOutcomeStatus = 'pending' | 'hit' | 'miss' | 'flat';

export interface ScorecardRecentCall {
  signalId: string;
  detectedAt: string;
  monitorUrl: string;
  asset: string | null;
  detectorTypes: string[];
  /** The vertical whose grading authority judged this call: 'code' | 'science'. */
  domain: 'code' | 'science';
  conviction: number | null;
  thesis: string | null;
  recommendedAction: 'long' | 'short' | 'none' | 'alert' | 'investigate' | null;
  tradeTxHash: string | null;
  outcomes: OutcomePill;
  outcomeStatus: RecentCallOutcomeStatus;
  /**
   * HCS proof-chain message id. '0.0.…' prefix = committed, other = failed
   * write, null = notarization in flight. Timeline stage derivation reads this.
   */
  hcsMessageId: string | null;
  /** Replay signals are labelled so they never read as live results. */
  evaluationMode: 'live' | 'replay';
  /** [science] verdict state — null until the record produces an event. */
  event: RecentCallEvent | null;
}

export interface ScorecardBySignalType {
  detectorType: string;
  total: number;
  /** Signals with a matured T+1d outcome — the hit-ratio denominator. */
  withT1d: number;
  hits: number;
  hitRatio: number;
  // Directional avg pct change at each window (sign-flipped so
  // positive = trade was right). Null until enough outcomes settle.
  avgT1hPct: number | null;
  avgT1dPct: number | null;
  avgT7dPct: number | null;
}

export interface ScorecardByConvictionBand {
  bandMin: number;
  bandMax: number;
  label: string;
  total: number;
  traded: number;
  /** Traded calls with a matured T+1d outcome — the hit-ratio denominator. */
  closed: number;
  hits: number;
  hitRatio: number;
  avgT1hPct: number | null;
  avgT1dPct: number | null;
  avgT7dPct: number | null;
}

export interface ScorecardByWatchlist {
  monitorId: string;
  url: string;
  total: number;
  /** Signals with a matured T+1d outcome — the hit-ratio denominator. */
  withT1d: number;
  hits: number;
  hitRatio: number;
}

export interface ScorecardResponse {
  totalSignals: number;
  totalTrades: number;
  hitRatio: number;
  cumulativePnlUsd: number;
  sharpe: number;
  maxDrawdownUsd: number;
  outcomesSummary: { closed: number; pending: number };
  bySignalType: ScorecardBySignalType[];
  byWatchlist: ScorecardByWatchlist[];
  byConvictionBand: ScorecardByConvictionBand[];
  recentCalls: ScorecardRecentCall[];
  proofCoverage: { withHederaHcs: number; totalSignals: number; pct: number };
  generatedAt: string;
}

// [science] vertical — event-based integrity metrics. No price windows;
// an alert is judged against the dated scientific record.
export interface ScorecardScienceAlert {
  signalId: string;
  detectedAt: string;
  monitorUrl: string;
  asset: string | null;
  evaluationMode: 'live' | 'replay';
  action: 'alert';
  conviction: number | null;
  thesis: string | null;
  primaryDetector: string | null;
  eventKind: 'retraction' | 'correction' | 'disclosure' | 'release' | null;
  eventAt: string | null;
  eventSource: string | null;
  eventSourceUrl: string | null;
  eventMatchStatus: 'unreviewed' | 'candidate' | 'confirmed' | 'rejected' | null;
  leadDays: number | null;
}

export interface ScorecardScienceCohort {
  totalSignals: number;
  totalAlerts: number;
  totalInvestigations: number;
  totalNoise: number;
  confirmedEvents: number;
  precision: number | null;
  avgLeadDays: number | null;
  maxLeadDays: number | null;
}

export interface ScorecardScienceResponse {
  totalAlerts: number;
  confirmedEvents: number;
  precision: number | null;
  avgLeadDays: number | null;
  maxLeadDays: number | null;
  cohorts: { live: ScorecardScienceCohort; replay: ScorecardScienceCohort };
  alerts: ScorecardScienceAlert[];
  page: number;
  pageSize: number;
  totalPages: number;
  generatedAt: string;
}

// ── Signal source attribution ─────────────────────────────────

export type SignalSourceCategory = 'commit' | 'narrative' | 'thesis' | 'proactive';

export interface SignalSource {
  category: SignalSourceCategory;
  label: string;
  explanation: string;
  tag: string;
}

// ── Portfolio ─────────────────────────────────────────────────

export interface PositionReasoning {
  signalId: string | null;
  thesis: string | null;
  recommendedAction: 'long' | 'short' | 'none' | null;
  conviction: number | null;
  detectorTypes: string[];
  sourceCategory: SignalSourceCategory;
  sourceLabel: string;
  sourceExplanation: string;
  repo: string | null;
}

export interface PortfolioSummary {
  totalOpenPositions: number;
  totalClosedPositions: number;
  totalInvestedUsd: number;
  currentValueUsd: number;
  unrealizedPnlUsd: number;
  realizedPnlUsd: number;
  winRate: number | null;
  bestTradePct: number | null;
  worstTradePct: number | null;
  avgHoldTimeHours: number | null;
}

export type PositionVenue = 'paper' | 'spot' | 'propr';

export interface OpenPosition {
  id: string;
  asset: string;
  chain: string;
  direction: string;
  venue: PositionVenue;
  entryAmount: number;
  entryPriceUsd: number | null;
  entryTxHash: string | null;
  openedAt: string;
  convictionAtOpen: number | null;
  currentPriceUsd: number | null;
  unrealizedPnlUsd: number | null;
  unrealizedPnlPct: number | null;
  takeProfitPrice: number | null;
  stopLossPrice: number | null;
  reasoning: PositionReasoning | null;
}

export interface ClosedPosition {
  id: string;
  asset: string;
  chain: string;
  direction: string;
  venue: PositionVenue;
  entryAmount: number;
  entryPriceUsd: number | null;
  exitAmount: number;
  exitPriceUsd: number | null;
  pnlPct: number;
  pnlUsd: number;
  openedAt: string;
  closedAt: string;
  convictionAtOpen: number | null;
  reasoning: PositionReasoning | null;
}

export interface PortfolioResponse {
  summary: PortfolioSummary;
  open: OpenPosition[];
  closed: ClosedPosition[];
}

// ── Prices + reasoning feed ───────────────────────────────────

/** Live snapshot of the spot price hub (CMC, refreshed ~10 min server-side). */
export interface PricesSnapshot {
  prices: Record<string, number>;
  updatedAt: string | null;
}

export interface ReasoningItem {
  signalId: string;
  detectedAt: string;
  createdAt: string;
  asset: string | null;
  monitorUrl: string;
  /** Internal wire vertical: 'code' (markets) | 'science' (research). */
  domain: 'code' | 'science';
  conditionSummary: string | null;
  detectorTypes: string[];
  conviction: number | null;
  thesis: string | null;
  recommendedAction: 'long' | 'short' | 'none' | 'alert' | 'investigate' | null;
  confidenceBand: 'low' | 'mid' | 'high' | null;
  rubricVersion: string;
  traded: boolean;
  /** P1: evidence-path membership for this signal, when assembled. */
  pathHash: string | null;
  chained: boolean;
}

export interface ReasoningFeedResponse {
  items: ReasoningItem[];
  count: number;
  generatedAt: string;
}

// ── Backtest ──────────────────────────────────────────────────

export interface ReplayResponsivenessProfile {
  repo: string;
  asset: string;
  from: string;
  to: string;
  flaggedBatches: number;
  scoredBatches: number;
  tradeGradeCalls: number;
  hitRateT1d: number | null;
  hitRateT7d: number | null;
  avgDirectionalT1d: number | null;
  avgDirectionalT7d: number | null;
  tier?: 'A' | 'B' | 'C';
  tierReason?: string;
  detectorBreakdown?: DetectorResponsivenessProfile[];
}

export interface DetectorResponsivenessProfile {
  detectorType: string;
  scoredBatches: number;
  tradeGradeCalls: number;
  hitRateT1d: number | null;
  hitRateT7d: number | null;
  avgDirectionalT1d: number | null;
  avgDirectionalT7d: number | null;
}

export interface TierDriftEntry {
  repo: string;
  mockTier: 'A' | 'B' | 'C';
  liveTier: 'A' | 'B' | 'C' | null;
  diverged: boolean;
}

export interface ResponsivenessCompareResponse {
  status: 'ready' | 'pending';
  mock?: ResponsivenessResponse;
  live?: ResponsivenessResponse | null;
  liveStatus?: string;
  drift?: TierDriftEntry[];
  message?: string;
}

export interface ForwardPaperEntry {
  signalId: string;
  repo: string;
  asset: string | null;
  detectedAt: string;
  conviction: number;
  recommendedAction: string;
  tierPolicy: string | null;
  liveConfirmed: boolean;
  t1dPct: number | null;
  hitT1d: boolean | null;
  matured: boolean;
}

export interface ForwardPaperResponse {
  days: number;
  entries: ForwardPaperEntry[];
  liveAgentCount: number;
  tradeGradeCount: number;
  hitRateT1d: number | null;
  avgDirectionalT1d: number | null;
  liveConfirmedCount: number;
}

export interface ResponsivenessResponse {
  from: string;
  to: string;
  mode: string;
  status?: 'ready' | 'pending';
  profiles: ReplayResponsivenessProfile[];
  completedAt?: string;
}

export interface RepoTierEntry {
  repo: string;
  asset: string;
  tier: 'A' | 'B' | 'C';
  tierReason: string;
  hitRateT7d: number | null;
  hitRateT1d: number | null;
}

export interface RepoTiersResponse {
  mode: string;
  completedAt?: string;
  status?: 'ready' | 'pending' | 'idle';
  tiers: RepoTierEntry[];
}

// ── Intelligence dashboard ────────────────────────────────────

export interface VelocityReading {
  monitorId: string;
  url: string;
  repo: string;
  asset: string | null;
  current7d: number;
  baselineWeekly: number;
  stdWeekly: number;
  deviation: number;
  direction: 'elevated' | 'suppressed' | 'stable';
  triggered: boolean;
  score: number;
}

export interface PullRequestReading {
  monitorId: string;
  url: string;
  repo: string;
  asset: string | null;
  prNumber: number;
  title: string;
  author: string;
  prUrl: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  comments: number;
  reviewComments: number;
  labels: string[];
  score: number;
  confidence: number;
  reasons: string[];
  triggered: boolean;
}

export interface NearMissSignal {
  signalId: string;
  detectedAt: string;
  asset: string | null;
  sourceCategory: SignalSourceCategory;
  sourceLabel: string;
  conviction: number;
  recommendedAction: 'long' | 'short' | 'none';
  thesis: string | null;
  repo: string | null;
}

export interface SynthesisActivity {
  category: string;
  label: string;
  total: number;
  traded: number;
  avgConviction: number | null;
}

export interface IntelligenceSnapshot {
  generatedAt: string;
  velocity: VelocityReading[];
  pullRequests: PullRequestReading[];
  nearMisses: NearMissSignal[];
  synthesisActivity: SynthesisActivity[];
  thresholds: { velocitySigma: number; prScore: number; conviction: number };
}

// ── Admin ─────────────────────────────────────────────────────

export interface AdminStatusResponse {
  signals: { last24h: number; last7d: number; latestAt: string | null; latestId: string | null };
  agent: { scoresLast24h: number; dailySpendUsd: number; dailyBudgetUsd: number };
  trades: { filledAllTime: number };
  treasury: { activeWallets: number; defaultChain: string; defaultMode: string };
}

// ── Agentic market ────────────────────────────────────────────

export interface MarketSeller {
  id: string;
  slug: string;
  name: string;
  description: string;
  payeeAccountId: string;
  hcsTopicId: string | null;
  homepageUrl: string | null;
  metadata: Record<string, unknown>;
  signalCount?: number;
  firstSignalAt?: string | null;
  lastSignalAt?: string | null;
  tradeCount?: number;
  settledTradeCount?: number;
  volumeTinybar?: string;
  volumeHbar?: string;
}

export interface MarketListing {
  id: string;
  sellerId: string;
  slug: string;
  title: string;
  description: string;
  priceTinybar: string;
  priceHbar: string;
  asset: string;
  mimeType: string;
  outputSchema: Record<string, unknown>;
  active: boolean;
  sellerSlug?: string;
  sellerName?: string;
  sellerPayeeAccountId?: string;
  accessDurationSeconds?: number;
  accessTokenId?: string | null;
  accessTokenCreatedTxId?: string | null;
}

export interface MarketChallenge {
  id: string;
  sellerId?: string | null;
  listingId?: string | null;
  claimHash: string;
  statement: string;
  resolutionCriteria: Record<string, unknown>;
  closeTime: string;
  resolutionDeadline: string;
  contractId?: string | null;
  contractAddress?: string | null;
  createTxId?: string | null;
  status: string;
  outcome?: string | null;
  yesPoolTinybar?: string;
  noPoolTinybar?: string;
  positionCount?: number;
}

export interface MarketLedger {
  revenue: {
    trades: number;
    revenueTinybar: string;
    revenueHbar: string;
    internalHbar: string;
    externalHbar: string;
    externalTrades: number;
    internalPayers: string[];
  };
  stakes: {
    yesPoolHbar: string;
    noPoolHbar: string;
    paidOutHbar: string;
    openChallenges: number;
    resolvedChallenges: number;
    positions: number;
  };
  passes: { issued: number; grants: number };
  hcs: { anchoredEvents: number };
  byListing: Array<{ slug: string; title: string; trades: number; revenueHbar: string }>;
  revenueSeries: number[];
  recentPayouts: Array<{
    challengeId: string;
    participantAccountId: string;
    side: string;
    payoutHbar: string;
    payoutTxId: string | null;
    claimedAt: string;
  }>;
}

export interface MarketChallengeDetail {
  challenge: MarketChallenge;
  chain: {
    exists: boolean;
    closeTime: number;
    resolutionDeadline: number;
    yesPool: string;
    noPool: string;
    outcome: number;
    evidenceHash: string;
    resolver: string;
  } | null;
  positions: Array<{
    id: string;
    participantAccountId: string;
    side: string;
    amountTinybar: string;
    stakeTxId: string | null;
    status: string;
  }>;
  chainNote: string;
}

export interface MarketEvent {
  id: string;
  eventType: string;
  sellerSlug?: string | null;
  listingSlug?: string | null;
  paymentReference?: string | null;
  hcsStatus: 'pending' | 'anchored' | 'failed' | 'skipped';
  hcsTxId: string | null;
  hcsError: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface MarketSellerProfile {
  seller: MarketSeller;
  listings: MarketListing[];
  reputation: {
    marketplaceFacts: {
      signalCount: number;
      firstSignalAt: string | null;
      lastSignalAt: string | null;
      tradeCount: number;
      settledTradeCount: number;
      volumeTinybar: string;
      volumeHbar: string;
    };
    adjudicatedPerformance: Record<string, unknown>;
  };
  recentEvents: MarketEvent[];
}

// ── Public client ─────────────────────────────────────────────

export const api = {
  listMonitors: () => reqCamel<Monitor[]>('/monitors'),
  getMonitor: (id: string) => reqCamel<Monitor & { signals: Signal[] }>(`/monitors/${id}`),

  listSignals: (monitorId?: string, includeHeartbeats?: boolean) => {
    const params = new URLSearchParams();
    if (monitorId) params.set('monitorId', monitorId);
    if (includeHeartbeats) params.set('includeHeartbeats', 'true');
    const qs = params.toString();
    return reqCamel<Signal[]>(`/signals${qs ? `?${qs}` : ''}`);
  },
  getSignal: (id: string) => reqCamel<SignalDetail>(`/signals/${id}`),
  getPublicProof: (id: string, shareToken?: string) =>
    reqCamel<SignalDetail>(
      `/proof/public/${id}${shareToken ? `?share=${encodeURIComponent(shareToken)}` : ''}`,
    ),

  listOrders: () =>
    reqCamel<
      Array<{
        id: string;
        orderParams: Record<string, unknown>;
        status: string;
        placedAt: string | null;
        cancelledAt: string | null;
        signalId: string;
        detectedAt: string;
        monitorId: string;
        monitorUrl: string;
      }>
    >('/orders'),

  listDlq: (limit = 50) =>
    reqCamel<{
      depth: number;
      jobs: Array<{
        monitorId: string;
        finalError: string;
        attemptsMade: number;
        movedAt: string;
      }>;
    }>(`/dlq?limit=${limit}`),

  getScorecard: () => reqCamel<ScorecardResponse>(`/scorecard`),
  getScorecardScience: (page = 1, pageSize = 20) =>
    reqCamel<ScorecardScienceResponse>(
      `/scorecard?domain=research&page=${encodeURIComponent(page)}&pageSize=${encodeURIComponent(pageSize)}`,
    ),
  getScorecardRecent: (limit?: number) =>
    reqCamel<ScorecardRecentCall[]>(`/scorecard/recent${limit ? `?limit=${limit}` : ''}`),

  /** 90-day replay sweep — background job; polls until ready. */
  getResponsiveness: async (): Promise<ResponsivenessResponse> => {
    const maxAttempts = 40;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const { data, status } =
        await reqCamelWithStatus<ResponsivenessResponse>(`/backtest/responsiveness`);
      if (status === 200 || data.status === 'ready' || (data.profiles?.length ?? 0) > 0) {
        return { ...data, status: 'ready' };
      }
      await new Promise((r) => setTimeout(r, 4_000));
    }
    throw new Error('responsiveness_timeout');
  },

  /** A/B/C tier list from latest responsiveness sweep (cached server-side). */
  getRepoTiers: () => reqCamel<RepoTiersResponse>(`/backtest/tiers`),

  /** Mock vs cached live A-tier profiles + tier drift. */
  getResponsivenessCompare: () =>
    reqCamel<ResponsivenessCompareResponse>(`/backtest/responsiveness/compare`),

  /** Forward paper log — live agent scores with matured T+1d outcomes. */
  getForwardPaper: (days = 7) =>
    reqCamel<ForwardPaperResponse>(`/backtest/forward-paper?days=${days}`),

  getAdminStatus: (adminKey: string) =>
    reqCamel<AdminStatusResponse>(`/admin/status`, {
      headers: { 'X-Admin-Key': adminKey },
    }),

  listPortfolio: () => reqCamel<PortfolioResponse>(`/portfolio`),

  getIntelligence: (refresh = false) =>
    reqCamel<IntelligenceSnapshot>(`/intelligence${refresh ? '?refresh=true' : ''}`),

  getPrices: () => reqCamel<PricesSnapshot>(`/prices`),

  listReasoning: (limit = 40) => reqCamel<ReasoningFeedResponse>(`/reasoning?limit=${limit}`),

  listMarketSellers: () => reqCamel<MarketSeller[]>('/market/sellers'),
  getMarketSeller: (slug: string) =>
    reqCamel<MarketSellerProfile>(`/market/sellers/${encodeURIComponent(slug)}`),
  listMarketListings: () => reqCamel<MarketListing[]>('/market/listings'),
  listMarketEvents: (limit = 50) => reqCamel<MarketEvent[]>(`/market/events?limit=${limit}`),
  listMarketChallenges: (status?: string) =>
    reqCamel<MarketChallenge[]>(
      `/market/challenges${status ? `?status=${encodeURIComponent(status)}` : ''}`,
    ),
  getMarketChallenge: (id: string) =>
    reqCamel<MarketChallengeDetail>(`/market/challenges/${encodeURIComponent(id)}`),
  getMarketLedger: () => reqCamel<MarketLedger>('/market/ledger'),
};

// Backwards-compatible re-exports for old callers that imported
// Monitor / Signal / SignalDetail from this module.
export type { ApiMonitor, MonitorStatus };
