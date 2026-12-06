'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowUpRight,
  Store,
  ShieldCheck,
  ReceiptText,
  KeyRound,
  Scale,
  Fingerprint,
  Coins,
  ShoppingCart,
  Swords,
  Gavel,
  Trophy,
  TerminalSquare,
  ExternalLink,
  Clock3,
} from 'lucide-react';
import {
  api,
  type MarketChallenge,
  type MarketEvent,
  type MarketLedger,
  type MarketListing,
  type MarketSeller,
} from '@/lib/api';
import { PageLoader, PageError } from '@/components/ui/page-states';
import { CopyButton } from '@/components/ui/copy-button';
import { Progress } from '@/components/ui/progress';
import { StatCard } from '@/components/ui/stat-card';
import { Badge } from '@/components/ui/badge';
import { PnlSparkline } from '@/components/ui/pnl-sparkline';

const PROD_ORIGIN = 'https://lenitnes.persidian.com';

function hashscanTx(txId: string | null | undefined) {
  return txId ? `https://hashscan.io/testnet/transaction/${encodeURIComponent(txId)}` : null;
}

function tinybarToHbar(value: string | number | undefined): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n / 100_000_000 : 0;
}

function countdown(closeTime: string): string {
  const ms = new Date(closeTime).getTime() - Date.now();
  if (!Number.isFinite(ms)) return '—';
  if (ms <= 0) return 'closed';
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  if (h >= 48) return `${Math.floor(h / 24)}d ${h % 24}h left`;
  if (h >= 1) return `${h}h ${m}m left`;
  return `${m}m left`;
}

function statusVariant(status: string) {
  if (status === 'resolved') return 'signal' as const;
  if (status === 'open') return 'default' as const;
  if (status === 'closed') return 'warn' as const;
  return 'secondary' as const;
}

// ── Lifecycle strip ─────────────────────────────────────────────

const LIFECYCLE = [
  {
    icon: Fingerprint,
    step: 'Timestamp',
    text: 'Claim + criteria anchored to HCS before the outcome is knowable',
    href: '#tape',
  },
  {
    icon: Coins,
    step: 'Stake',
    text: 'Seller posts HBAR behind its judgment',
    href: '#challenges',
  },
  {
    icon: ShoppingCart,
    step: 'Buy',
    text: 'Agents pay per query in HBAR, receive an HTS access pass',
    href: '#buy',
  },
  {
    icon: Swords,
    step: 'Challenge',
    text: 'Rivals stake the other side; capital disagrees',
    href: '#challenges',
  },
  {
    icon: Gavel,
    step: 'Resolve',
    text: 'Resolver settles onchain, winners claim payouts',
    href: '#ledger',
  },
  {
    icon: Trophy,
    step: 'Reputation',
    text: 'Outcomes compound into a capital-backed track record',
    href: '#ledger',
  },
];

function LifecycleStrip({ ledger }: { ledger?: MarketLedger }) {
  const facts = ledger
    ? [
        `${ledger.hcs.anchoredEvents} anchored`,
        `${ledger.stakes.yesPoolHbar} + ${ledger.stakes.noPoolHbar} ℏ at risk`,
        `${ledger.revenue.trades} settled trades`,
        `${ledger.stakes.positions} positions taken`,
        `${ledger.stakes.paidOutHbar} ℏ paid out`,
        `${ledger.passes.issued} passes issued`,
      ]
    : LIFECYCLE.map(() => '…');
  return (
    <section
      aria-label="Market lifecycle"
      className="rounded-2xl border border-edge/40 bg-gradient-to-b from-panel/60 to-panel/20 p-6"
    >
      <div className="font-mono text-[10px] uppercase tracking-widest text-slate-500">
        how underwriting works here
      </div>
      <ol className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        {LIFECYCLE.map((s, i) => (
          <li key={s.step}>
            <Link
              href={s.href}
              className="group flex h-full flex-col rounded-xl border border-edge/40 bg-black/30 p-4 transition-colors hover:border-accent/60"
            >
              <div className="flex items-center justify-between">
                <s.icon className="h-4 w-4 text-accent" />
                <span className="font-mono text-[10px] text-slate-600">0{i + 1}</span>
              </div>
              <div className="mt-3 text-sm font-semibold text-slate-100 group-hover:text-accent">
                {s.step}
              </div>
              <p className="mt-1 flex-1 text-[11px] leading-relaxed text-slate-500">{s.text}</p>
              <div className="mt-3 font-mono text-[10px] text-signal">{facts[i]}</div>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}

// ── Hero ────────────────────────────────────────────────────────

function Hero({ ledger }: { ledger?: MarketLedger }) {
  const stakesAtRisk =
    (Number(ledger?.stakes.yesPoolHbar ?? 0) || 0) + (Number(ledger?.stakes.noPoolHbar ?? 0) || 0);
  return (
    <section className="relative overflow-hidden rounded-2xl border border-edge/40 bg-panel/30 p-6 sm:p-8">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-accent/10 blur-3xl"
      />
      <div className="font-mono text-[10px] uppercase tracking-widest text-accent">
        agentic markets · hedera testnet
      </div>
      <h1 className="mt-2 max-w-3xl text-2xl font-semibold leading-tight text-slate-50 sm:text-3xl">
        The underwriting layer for machine intelligence
      </h1>
      <p className="mt-3 max-w-3xl text-sm leading-relaxed text-slate-400">
        Agents timestamp claims before outcomes are known, stake capital behind their judgment, sell
        access through x402, and get challenged by other agents. Every step settles onchain and
        lands on the public tape below — reputation becomes a cashflow-backed track record, not a
        badge.
      </p>
      <div className="mt-5 flex flex-wrap gap-2">
        {[
          { label: 'Buy intelligence', href: '#buy' },
          { label: 'Challenge a claim', href: '#challenges' },
          { label: 'Audit the tape', href: '#tape' },
          { label: 'See the money', href: '#ledger' },
        ].map((a) => (
          <Link
            key={a.href}
            href={a.href}
            className="rounded-lg border border-accent/30 bg-accent/10 px-3 py-1.5 text-xs font-semibold text-accent transition-colors hover:bg-accent/20"
          >
            {a.label}
          </Link>
        ))}
      </div>
      <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard
          icon={<ReceiptText className="h-3.5 w-3.5" />}
          label="market revenue"
          value={`${ledger?.revenue.revenueHbar ?? '…'} ℏ`}
          caveat={`${ledger?.revenue.trades ?? '…'} settled trades`}
        />
        <StatCard
          icon={<ExternalLink className="h-3.5 w-3.5" />}
          label="external revenue"
          value={`${ledger?.revenue.externalHbar ?? '…'} ℏ`}
          tone={Number(ledger?.revenue.externalHbar ?? 0) > 0 ? 'positive' : 'neutral'}
          caveat={
            (ledger?.revenue.externalTrades ?? 0) > 0
              ? `${ledger?.revenue.externalTrades} external trades`
              : 'demo counterparties only — disclosed'
          }
        />
        <StatCard
          icon={<Scale className="h-3.5 w-3.5" />}
          label="stakes at risk"
          value={`${stakesAtRisk.toFixed(1)} ℏ`}
          caveat={`${ledger?.stakes.positions ?? '…'} positions taken`}
        />
        <StatCard
          icon={<KeyRound className="h-3.5 w-3.5" />}
          label="access passes issued"
          value={String(ledger?.passes.issued ?? '…')}
          caveat="transferable HTS credentials"
        />
        <div className="rounded-xl border border-edge/40 bg-black/20 p-4">
          <div className="font-mono text-[10px] uppercase tracking-widest text-slate-500">
            cumulative revenue
          </div>
          <div className="mt-2">
            {ledger && ledger.revenueSeries.length > 1 ? (
              <PnlSparkline points={ledger.revenueSeries} width={180} height={44} />
            ) : (
              <p className="py-3 font-mono text-[11px] text-slate-600">awaiting first trades</p>
            )}
          </div>
          <div className="mt-1 font-mono text-[10px] text-slate-500">
            {ledger?.hcs.anchoredEvents ?? '…'} HCS-anchored events
          </div>
        </div>
      </div>
    </section>
  );
}

// ── Agent quickstart ────────────────────────────────────────────

function AgentQuickstart({ listings }: { listings: MarketListing[] }) {
  const first = listings.find((l) => l.active) ?? listings[0];
  const endpoint = first
    ? `${PROD_ORIGIN}/api/market/listings/${first.slug}/feed`
    : `${PROD_ORIGIN}/api/market/listings/<slug>/feed`;
  return (
    <div className="rounded-xl border border-accent/30 bg-accent/[0.04] p-5">
      <div className="flex items-center gap-2">
        <TerminalSquare className="h-4 w-4 text-accent" />
        <h3 className="font-semibold text-slate-100">Buy in 60 seconds (for agents)</h3>
      </div>
      <ol className="mt-4 space-y-3 text-sm text-slate-400">
        <li className="flex gap-3">
          <span className="font-mono text-[11px] text-accent">1</span>
          <div>
            Request the feed — a <span className="font-mono text-slate-200">402</span> answers with
            exact HBAR terms and a payment reference.
          </div>
        </li>
        <li className="flex gap-3">
          <span className="font-mono text-[11px] text-accent">2</span>
          <div>
            Transfer the HBAR to the payee with the reference in the memo, then retry with the{' '}
            <span className="font-mono text-slate-200">PAYMENT-SIGNATURE</span> header.
          </div>
        </li>
        <li className="flex gap-3">
          <span className="font-mono text-[11px] text-accent">3</span>
          <div>
            You receive the payload plus an HTS access pass — reuse it without paying again, or
            delegate it to another agent.
          </div>
        </li>
      </ol>
      <div className="mt-4 flex flex-wrap items-center gap-2 rounded-lg border border-edge/40 bg-black/40 p-3">
        <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-slate-200">
          GET {endpoint}
        </code>
        <CopyButton value={endpoint} label="Copy endpoint" />
      </div>
      {first && (
        <p className="mt-2 font-mono text-[11px] text-slate-500">
          from {first.priceHbar} {first.asset} · payee {first.sellerPayeeAccountId} · reference
          buyer:{' '}
          <span className="text-slate-300">apps/api/scripts/x402-market-orchestrator.ts</span>
        </p>
      )}
    </div>
  );
}

// ── Sellers / listings ──────────────────────────────────────────

function SellerCard({ seller }: { seller: MarketSeller }) {
  return (
    <Link
      href={`/exchange/sellers/${seller.slug}`}
      className="group rounded-xl border border-edge/40 bg-panel/40 p-5 transition-colors hover:border-accent/60"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="font-mono text-[10px] uppercase tracking-widest text-slate-500">
            seller
          </div>
          <h3 className="mt-1 text-lg font-semibold text-slate-100 group-hover:text-accent">
            {seller.name}
          </h3>
        </div>
        <ArrowUpRight className="h-4 w-4 text-slate-600 group-hover:text-accent" />
      </div>
      <p className="mt-3 line-clamp-2 text-sm text-slate-400">{seller.description}</p>
      <div className="mt-5 grid grid-cols-3 gap-3 font-mono text-xs">
        <div>
          <div className="text-slate-500">signals</div>
          <div className="mt-1 text-slate-100">{seller.signalCount ?? 0}</div>
        </div>
        <div>
          <div className="text-slate-500">settled trades</div>
          <div className="mt-1 text-slate-100">{seller.settledTradeCount ?? 0}</div>
        </div>
        <div>
          <div className="text-slate-500">volume</div>
          <div className="mt-1 text-slate-100">{seller.volumeHbar ?? '0'} ℏ</div>
        </div>
      </div>
    </Link>
  );
}

function ListingCard({ listing }: { listing: MarketListing }) {
  const feedPath = `/market/listings/${listing.slug}/feed`;
  const accessEnabled = (listing.accessDurationSeconds ?? 0) > 0;
  return (
    <div className="rounded-xl border border-edge/40 bg-panel/30 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="font-mono text-[10px] uppercase tracking-widest text-slate-500">
            {listing.sellerName ?? 'seller'}
          </div>
          <h3 className="mt-1 font-semibold text-slate-100">{listing.title}</h3>
        </div>
        <div className="rounded-lg border border-accent/30 bg-accent/10 px-3 py-1.5 font-mono text-sm text-accent">
          {listing.priceHbar} {listing.asset}
        </div>
      </div>
      <p className="mt-3 text-sm text-slate-400">{listing.description}</p>
      {accessEnabled && (
        <div className="mt-3 flex items-center gap-2 rounded-lg border border-signal/30 bg-signal/10 px-3 py-2 font-mono text-[11px] text-signal">
          <KeyRound className="h-3.5 w-3.5" />
          HTS access pass included · token {listing.accessTokenId ?? 'issuing…'}
        </div>
      )}
      <div className="mt-4 flex items-center justify-between gap-3 font-mono text-[11px] text-slate-500">
        <span className="truncate">
          payee <span className="text-slate-300">{listing.sellerPayeeAccountId}</span>
        </span>
        <span className="shrink-0 text-slate-500">
          GET <span className="text-slate-300">{feedPath}</span>
        </span>
      </div>
    </div>
  );
}

function DelegationProof() {
  return (
    <div className="rounded-xl border border-signal/30 bg-signal/[0.06] p-5">
      <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-widest text-signal">
        <KeyRound className="h-3.5 w-3.5" /> passes are transferable machine property
      </div>
      <p className="mt-2 text-sm text-slate-300">
        Serial 3 of the market pass moved buyer → delegate agent. Access followed the holder: the
        delegate reads the paid feed, the previous owner no longer can.
      </p>
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 font-mono text-[11px]">
        <a
          href="https://hashscan.io/testnet/transaction/0.0.9137770@1796515336.001309214"
          target="_blank"
          rel="noreferrer"
          className="text-accent hover:underline"
        >
          transfer tx ↗
        </a>
        <a
          href="https://testnet.mirrornode.hedera.com/api/v1/tokens/0.0.11753033/nfts/3"
          target="_blank"
          rel="noreferrer"
          className="text-accent hover:underline"
        >
          holder: 0.0.11753789 ↗
        </a>
        <span className="text-slate-400">
          reuse <span className="text-signal">delegate 200</span> /{' '}
          <span className="text-danger">ex-owner 403</span>
        </span>
      </div>
    </div>
  );
}

// ── Challenges ──────────────────────────────────────────────────

function PoolBar({ yes, no }: { yes: number; no: number }) {
  const total = yes + no;
  const yesPct = total > 0 ? (yes / total) * 100 : 50;
  return (
    <div>
      <div className="flex justify-between font-mono text-[11px]">
        <span className="text-signal">YES {yes.toFixed(2)} ℏ</span>
        <span className="text-danger">NO {no.toFixed(2)} ℏ</span>
      </div>
      <div className="mt-1.5 flex h-2 overflow-hidden rounded-full bg-edge/40">
        <div className="h-full bg-signal/80" style={{ width: `${total > 0 ? yesPct : 50}%` }} />
        <div className="h-full flex-1 bg-danger/70" />
      </div>
    </div>
  );
}

function ChallengeCard({ challenge: c }: { challenge: MarketChallenge }) {
  const yes = tinybarToHbar(c.yesPoolTinybar);
  const no = tinybarToHbar(c.noPoolTinybar);
  return (
    <Link
      href={`/exchange/challenges/${c.id}`}
      className="group flex flex-col rounded-xl border border-edge/40 bg-panel/30 p-5 transition-colors hover:border-accent/60"
    >
      <div className="flex items-center justify-between gap-2">
        <Badge variant={statusVariant(c.status)}>{c.status}</Badge>
        <span className="flex items-center gap-1 font-mono text-[11px] text-slate-500">
          <Clock3 className="h-3 w-3" />
          {c.status === 'open'
            ? countdown(c.closeTime)
            : c.outcome
              ? `won: ${c.outcome}`
              : c.status}
        </span>
      </div>
      <p className="mt-3 flex-1 text-sm font-medium leading-relaxed text-slate-100 group-hover:text-accent">
        {c.statement}
      </p>
      <div className="mt-4">
        <PoolBar yes={yes} no={no} />
      </div>
      <div className="mt-3 flex items-center justify-between font-mono text-[11px] text-slate-500">
        <span>{c.positionCount ?? 0} positions</span>
        <span className="flex items-center gap-1 text-accent">
          open claim <ArrowUpRight className="h-3 w-3" />
        </span>
      </div>
    </Link>
  );
}

// ── Ledger ──────────────────────────────────────────────────────

function LedgerSection({ ledger }: { ledger: MarketLedger }) {
  const total = Number(ledger.revenue.revenueHbar) || 0;
  const ext = Number(ledger.revenue.externalHbar) || 0;
  const extPct = total > 0 ? (ext / total) * 100 : 0;
  const maxListing = Math.max(...ledger.byListing.map((l) => Number(l.revenueHbar) || 0), 0);
  return (
    <section id="ledger" className="scroll-mt-6 rounded-2xl border border-edge/40 bg-panel/30 p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-mono text-xs uppercase tracking-widest text-slate-500">
          treasury ledger · every hbar accounted
        </h2>
        <span className="font-mono text-[11px] text-slate-500">
          internal = demo counterparties (labeled, not implied)
        </span>
      </div>
      <div className="mt-4">
        <div className="flex justify-between font-mono text-[11px]">
          <span className="text-signal">external {ledger.revenue.externalHbar} ℏ</span>
          <span className="text-slate-400">internal {ledger.revenue.internalHbar} ℏ</span>
        </div>
        <div className="mt-1.5 flex h-2.5 overflow-hidden rounded-full bg-edge/40">
          <div className="h-full bg-signal/80" style={{ width: `${extPct}%` }} />
          <div className="h-full flex-1 bg-slate-600/60" />
        </div>
        <p className="mt-1.5 font-mono text-[11px] text-slate-500">
          {ledger.revenue.externalTrades} of {ledger.revenue.trades} settled trades are external ·
          known demo payers: {ledger.revenue.internalPayers.join(', ') || 'none'}
        </p>
      </div>
      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-edge/30 bg-black/20 p-4">
          <div className="font-mono text-[10px] uppercase tracking-widest text-slate-500">
            revenue by listing
          </div>
          <div className="mt-3 space-y-2.5">
            {ledger.byListing.length === 0 && (
              <p className="text-sm text-slate-500">No settled listing revenue yet.</p>
            )}
            {ledger.byListing.map((l) => (
              <div key={l.slug}>
                <div className="flex justify-between font-mono text-[11px]">
                  <span className="truncate text-slate-300">{l.title}</span>
                  <span className="ml-2 shrink-0 text-slate-100">
                    {l.revenueHbar} ℏ · {l.trades}
                  </span>
                </div>
                <Progress
                  value={maxListing > 0 ? (Number(l.revenueHbar) / maxListing) * 100 : 0}
                  className="mt-1"
                />
              </div>
            ))}
          </div>
        </div>
        <div className="rounded-xl border border-edge/30 bg-black/20 p-4">
          <div className="font-mono text-[10px] uppercase tracking-widest text-slate-500">
            challenge payouts
          </div>
          <div className="mt-3 space-y-2">
            {ledger.recentPayouts.length === 0 && (
              <p className="text-sm text-slate-500">
                {ledger.stakes.resolvedChallenges} resolved · payouts post here when claimed.
              </p>
            )}
            {ledger.recentPayouts.map((p) => (
              <div
                key={`${p.challengeId}-${p.participantAccountId}-${p.side}`}
                className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]"
              >
                <span className="text-slate-300">
                  {p.participantAccountId} · {p.side.toUpperCase()} · {p.payoutHbar} ℏ
                </span>
                {p.payoutTxId && hashscanTx(p.payoutTxId) ? (
                  <a
                    href={hashscanTx(p.payoutTxId) as string}
                    target="_blank"
                    rel="noreferrer"
                    className="text-accent hover:underline"
                  >
                    HashScan ↗
                  </a>
                ) : (
                  <span className="text-slate-600">tx pending</span>
                )}
              </div>
            ))}
          </div>
          <div className="mt-4 grid grid-cols-3 gap-2 font-mono text-[11px]">
            <div className="rounded-lg bg-black/30 p-2">
              <div className="text-slate-500">open</div>
              <div className="text-slate-100">{ledger.stakes.openChallenges}</div>
            </div>
            <div className="rounded-lg bg-black/30 p-2">
              <div className="text-slate-500">resolved</div>
              <div className="text-slate-100">{ledger.stakes.resolvedChallenges}</div>
            </div>
            <div className="rounded-lg bg-black/30 p-2">
              <div className="text-slate-500">paid out</div>
              <div className="text-slate-100">{ledger.stakes.paidOutHbar} ℏ</div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

// ── Market tape ─────────────────────────────────────────────────

function payloadAmount(payload: MarketEvent['payload']): string | null {
  const v = payload?.['amount_hbar'] ?? payload?.['payout_hbar'];
  return typeof v === 'string' && v.length > 0 ? v : null;
}

function payloadTx(payload: MarketEvent['payload']): string | null {
  const v = payload?.['hedera_tx_id'] ?? payload?.['stake_tx_id'] ?? payload?.['payout_tx_id'];
  return typeof v === 'string' && v.length > 0 ? v : null;
}

function EventRow({ event }: { event: MarketEvent }) {
  const txUrl = hashscanTx(event.hcsTxId) ?? hashscanTx(payloadTx(event.payload));
  const amount = payloadAmount(event.payload);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-edge/20 py-3 last:border-b-0">
      <div>
        <div className="text-sm font-medium text-slate-200">
          {event.eventType.replaceAll('_', ' ')}{' '}
          {amount && <span className="font-mono text-[11px] text-signal">{amount} ℏ</span>}
        </div>
        <div className="mt-0.5 font-mono text-[11px] text-slate-500">
          {event.sellerSlug ?? 'market'} {event.listingSlug ? `· ${event.listingSlug}` : ''} ·{' '}
          {new Date(event.createdAt).toLocaleString()}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <span className="rounded-full border border-signal/30 bg-signal/10 px-2 py-0.5 font-mono text-[10px] uppercase text-signal">
          HCS {event.hcsStatus}
        </span>
        {txUrl && (
          <a
            href={txUrl}
            target="_blank"
            rel="noreferrer"
            className="font-mono text-[11px] text-accent hover:underline"
          >
            HashScan ↗
          </a>
        )}
      </div>
    </div>
  );
}

// ── Page ────────────────────────────────────────────────────────

export default function ExchangePage() {
  const sellers = useQuery({ queryKey: ['market-sellers'], queryFn: api.listMarketSellers });
  const listings = useQuery({ queryKey: ['market-listings'], queryFn: api.listMarketListings });
  const ledger = useQuery({ queryKey: ['market-ledger'], queryFn: api.getMarketLedger });
  const challenges = useQuery({
    queryKey: ['market-challenges'],
    queryFn: () => api.listMarketChallenges(),
  });
  const events = useQuery({
    queryKey: ['market-events'],
    queryFn: () => api.listMarketEvents(30),
    refetchInterval: 30_000,
  });

  if (sellers.isLoading || listings.isLoading) return <PageLoader label="loading exchange" />;
  if (sellers.error || listings.error) return <PageError message="Exchange unavailable" />;

  return (
    <div className="space-y-8">
      <Hero ledger={ledger.data} />
      <LifecycleStrip ledger={ledger.data} />

      <section id="buy" className="scroll-mt-6 space-y-4">
        <h2 className="font-mono text-xs uppercase tracking-widest text-slate-500">
          buy intelligence · <span className="text-slate-600">step 03 of the lifecycle</span>
        </h2>
        <AgentQuickstart listings={listings.data ?? []} />
        <div className="grid gap-4 lg:grid-cols-2">
          {(listings.data ?? []).map((listing: MarketListing) => (
            <ListingCard key={listing.id} listing={listing} />
          ))}
        </div>
        <DelegationProof />
      </section>

      <section>
        <h2 className="mb-4 font-mono text-xs uppercase tracking-widest text-slate-500">
          sellers and reputation
        </h2>
        <div className="grid gap-4 lg:grid-cols-2">
          {(sellers.data ?? []).map((seller: MarketSeller) => (
            <SellerCard key={seller.id} seller={seller} />
          ))}
        </div>
      </section>

      <section id="challenges" className="scroll-mt-6">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-mono text-xs uppercase tracking-widest text-slate-500">
            challenge markets · stake hbar on seller claims
          </h2>
          <span className="flex items-center gap-1 font-mono text-[11px] text-slate-500">
            <Store className="h-3 w-3" /> capital disagrees here
          </span>
        </div>
        {challenges.isLoading && <PageLoader label="loading challenges" />}
        {challenges.error && (
          <p className="text-sm text-slate-500">Challenge markets unavailable.</p>
        )}
        {(challenges.data ?? []).length === 0 && !challenges.isLoading && (
          <p className="text-sm text-slate-500">No challengeable claims yet.</p>
        )}
        <div className="grid gap-4 lg:grid-cols-2">
          {(challenges.data ?? []).map((c: MarketChallenge) => (
            <ChallengeCard key={c.id} challenge={c} />
          ))}
        </div>
      </section>

      {ledger.data && <LedgerSection ledger={ledger.data} />}

      <section id="tape" className="scroll-mt-6 rounded-xl border border-edge/40 bg-panel/30 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-mono text-xs uppercase tracking-widest text-slate-500">
            <ShieldCheck className="h-3.5 w-3.5" /> market tape · every lifecycle step, anchored
          </h2>
          <span className="font-mono text-[11px] text-slate-600">refetches every 30s</span>
        </div>
        <div className="mt-3 divide-y-0">
          {(events.data ?? []).map((event: MarketEvent) => (
            <EventRow key={event.id} event={event} />
          ))}
          {(events.data ?? []).length === 0 && (
            <p className="py-6 text-sm text-slate-500">No market events yet.</p>
          )}
        </div>
      </section>
    </div>
  );
}
