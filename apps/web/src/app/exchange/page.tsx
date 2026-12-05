'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowUpRight,
  Store,
  ShieldCheck,
  ReceiptText,
  RadioTower,
  KeyRound,
  Scale,
} from 'lucide-react';
import {
  api,
  type MarketChallenge,
  type MarketEvent,
  type MarketListing,
  type MarketSeller,
} from '@/lib/api';
import { PageLoader, PageError } from '@/components/ui/page-states';

function hashscanTx(txId: string | null | undefined) {
  return txId ? `https://hashscan.io/testnet/transaction/${encodeURIComponent(txId)}` : null;
}

function eventTone(status: MarketEvent['hcsStatus']) {
  if (status === 'anchored') return 'border-signal/30 bg-signal/10 text-signal';
  if (status === 'failed') return 'border-danger/30 bg-danger/10 text-danger';
  if (status === 'skipped') return 'border-slate-600 bg-slate-800/60 text-slate-400';
  return 'border-accent/30 bg-accent/10 text-accent';
}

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
  const challengePath = `/market/listings/${listing.slug}/feed`;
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
      <div className="mt-4 space-y-2 font-mono text-[11px] text-slate-500">
        <div className="flex justify-between gap-3">
          <span>payee</span>
          <span className="text-slate-300">{listing.sellerPayeeAccountId}</span>
        </div>
        <div className="flex justify-between gap-3">
          <span>paid endpoint</span>
          <span className="truncate text-slate-300">GET {challengePath}</span>
        </div>
      </div>
    </div>
  );
}

function EventRow({ event }: { event: MarketEvent }) {
  const txUrl = hashscanTx(event.hcsTxId);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-edge/20 py-3 last:border-b-0">
      <div>
        <div className="text-sm font-medium text-slate-200">
          {event.eventType.replaceAll('_', ' ')}
        </div>
        <div className="mt-0.5 font-mono text-[11px] text-slate-500">
          {event.sellerSlug ?? 'market'} {event.listingSlug ? `· ${event.listingSlug}` : ''} ·{' '}
          {new Date(event.createdAt).toLocaleString()}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <span
          className={`rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase ${eventTone(event.hcsStatus)}`}
        >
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

function ChallengesSection() {
  const challenges = useQuery({
    queryKey: ['market-challenges'],
    queryFn: () => api.listMarketChallenges(),
  });
  if (challenges.isLoading) return <PageLoader label="loading challenges" />;
  if (challenges.error)
    return <p className="text-sm text-slate-500">Challenge markets unavailable.</p>;
  if ((challenges.data ?? []).length === 0)
    return <p className="text-sm text-slate-500">No challengeable claims yet.</p>;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {(challenges.data ?? []).map((c: MarketChallenge) => (
        <div key={c.id} className="rounded-xl border border-edge/40 bg-panel/30 p-5">
          <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-widest text-slate-500">
            <Scale className="h-3.5 w-3.5" /> challenge · {c.status}
            {c.outcome && <span className="text-signal">· {c.outcome}</span>}
          </div>
          <p className="mt-2 text-sm font-medium text-slate-100">{c.statement}</p>
          <div className="mt-3 space-y-1 font-mono text-[11px] text-slate-500">
            <div className="flex justify-between gap-3">
              <span>claim</span>
              <span className="truncate text-slate-300">{c.claimHash.slice(0, 18)}…</span>
            </div>
            <div className="flex justify-between gap-3">
              <span>close</span>
              <span className="text-slate-300">{new Date(c.closeTime).toLocaleString()}</span>
            </div>
            {c.contractId && (
              <div className="flex justify-between gap-3">
                <span>contract</span>
                <a
                  href={`https://hashscan.io/testnet/contract/${c.contractId}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-accent hover:underline"
                >
                  {c.contractId} ↗
                </a>
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

export default function ExchangePage() {
  const sellers = useQuery({ queryKey: ['market-sellers'], queryFn: api.listMarketSellers });
  const listings = useQuery({ queryKey: ['market-listings'], queryFn: api.listMarketListings });
  const events = useQuery({
    queryKey: ['market-events'],
    queryFn: () => api.listMarketEvents(30),
    refetchInterval: 30_000,
  });

  if (sellers.isLoading || listings.isLoading) return <PageLoader label="loading exchange" />;
  if (sellers.error || listings.error) return <PageError message="Exchange unavailable" />;

  return (
    <div className="space-y-8">
      <section className="rounded-2xl border border-edge/40 bg-panel/30 p-6">
        <div className="flex flex-wrap items-center gap-3">
          <div className="rounded-lg border border-accent/30 bg-accent/10 p-2 text-accent">
            <Store className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold text-slate-50">Agentic intelligence exchange</h1>
            <p className="mt-1 max-w-3xl text-sm text-slate-400">
              Agents discover intelligence sellers, inspect public performance facts, and pay
              per-listing HBAR terms through x402 on Hedera. Market events are notarized to HCS for
              auditability.
            </p>
          </div>
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          {[
            { icon: RadioTower, label: 'seller registry', value: sellers.data?.length ?? 0 },
            { icon: ReceiptText, label: 'active listings', value: listings.data?.length ?? 0 },
            {
              icon: ShieldCheck,
              label: 'auditable market events',
              value: events.data?.length ?? 0,
            },
          ].map((item) => (
            <div key={item.label} className="rounded-lg border border-edge/30 bg-black/20 p-4">
              <item.icon className="h-4 w-4 text-accent" />
              <div className="mt-3 text-xl font-semibold text-slate-100">{item.value}</div>
              <div className="font-mono text-[10px] uppercase tracking-widest text-slate-500">
                {item.label}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="mb-4 font-mono text-xs uppercase tracking-widest text-slate-500">
          Sellers and reputation
        </h2>
        <div className="grid gap-4 lg:grid-cols-2">
          {(sellers.data ?? []).map((seller) => (
            <SellerCard key={seller.id} seller={seller} />
          ))}
        </div>
      </section>

      <section>
        <h2 className="mb-4 font-mono text-xs uppercase tracking-widest text-slate-500">
          Payable listings
        </h2>
        <div className="grid gap-4 lg:grid-cols-2">
          {(listings.data ?? []).map((listing) => (
            <ListingCard key={listing.id} listing={listing} />
          ))}
        </div>
      </section>

      <section>
        <h2 className="mb-4 font-mono text-xs uppercase tracking-widest text-slate-500">
          Challenge markets · stake HBAR on seller claims
        </h2>
        <ChallengesSection />
      </section>

      <section className="rounded-xl border border-edge/40 bg-panel/30 p-5">
        <h2 className="font-mono text-xs uppercase tracking-widest text-slate-500">
          Recent market events
        </h2>
        <div className="mt-3 divide-y-0">
          {(events.data ?? []).map((event) => (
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
