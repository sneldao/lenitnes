'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import { api } from '@/lib/api';
import { PageLoader, PageError } from '@/components/ui/page-states';

export default function MarketSellerPage() {
  const params = useParams<{ slug: string }>();
  const slug = params.slug;
  const profile = useQuery({
    queryKey: ['market-seller', slug],
    queryFn: () => api.getMarketSeller(slug),
  });

  if (profile.isLoading) return <PageLoader label="loading seller reputation" />;
  if (profile.error || !profile.data) return <PageError message="Seller unavailable" />;
  const { seller, listings, reputation, recentEvents } = profile.data;
  const facts = reputation.marketplaceFacts;
  const adjudicated = reputation.adjudicatedPerformance as Record<string, unknown>;

  return (
    <div className="space-y-8">
      <Link
        href="/exchange"
        className="inline-flex items-center gap-2 text-sm text-slate-400 hover:text-accent"
      >
        <ArrowLeft className="h-4 w-4" /> Back to exchange
      </Link>

      <section className="rounded-2xl border border-edge/40 bg-panel/30 p-6">
        <div className="font-mono text-[10px] uppercase tracking-widest text-slate-500">
          seller profile
        </div>
        <h1 className="mt-2 text-2xl font-semibold text-slate-50">{seller.name}</h1>
        <p className="mt-3 max-w-3xl text-sm text-slate-400">{seller.description}</p>
        <div className="mt-5 flex flex-wrap gap-4 font-mono text-xs text-slate-500">
          <span>
            payee <span className="text-slate-200">{seller.payeeAccountId}</span>
          </span>
          <span>
            slug <span className="text-slate-200">{seller.slug}</span>
          </span>
        </div>
      </section>

      <section className="grid gap-4 sm:grid-cols-4">
        {[
          ['signals', facts.signalCount],
          ['settled trades', facts.settledTradeCount],
          ['trade volume', `${facts.volumeHbar} ℏ`],
          [
            'adjudication',
            adjudicated.status === 'available' ? 'available' : 'insufficient history',
          ],
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl border border-edge/40 bg-panel/30 p-4">
            <div className="text-xl font-semibold text-slate-100">{String(value)}</div>
            <div className="mt-1 font-mono text-[10px] uppercase tracking-widest text-slate-500">
              {label}
            </div>
          </div>
        ))}
      </section>

      <section className="rounded-xl border border-edge/40 bg-panel/30 p-5">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-accent" />
          <h2 className="font-semibold text-slate-100">Adjudicated performance</h2>
        </div>
        {adjudicated.status === 'available' ? (
          <div className="mt-4 grid gap-3 font-mono text-xs text-slate-400 sm:grid-cols-2">
            {Object.entries(adjudicated)
              .filter(([key]) => !['status', 'source', 'scorecard_url'].includes(key))
              .map(([key, value]) => (
                <div key={key} className="rounded-lg bg-black/20 p-3">
                  <div className="text-slate-500">{key.replaceAll('_', ' ')}</div>
                  <div className="mt-1 text-slate-100">
                    {typeof value === 'object' ? JSON.stringify(value) : String(value)}
                  </div>
                </div>
              ))}
          </div>
        ) : (
          <p className="mt-3 text-sm text-slate-400">
            This seller does not yet have adjudicated performance. Marketplace facts are shown
            separately rather than inflated into a track record.
          </p>
        )}
      </section>

      <section>
        <h2 className="mb-4 font-mono text-xs uppercase tracking-widest text-slate-500">
          Listings
        </h2>
        <div className="grid gap-4 lg:grid-cols-2">
          {listings.map((listing) => (
            <div key={listing.id} className="rounded-xl border border-edge/40 bg-panel/30 p-5">
              <div className="flex items-start justify-between gap-3">
                <h3 className="font-semibold text-slate-100">{listing.title}</h3>
                <span className="rounded-lg border border-accent/30 bg-accent/10 px-2 py-1 font-mono text-xs text-accent">
                  {listing.priceHbar} {listing.asset}
                </span>
              </div>
              <p className="mt-2 text-sm text-slate-400">{listing.description}</p>
              {(listing.accessDurationSeconds ?? 0) > 0 && (
                <div className="mt-3 font-mono text-[11px] text-signal">
                  HTS access pass · {listing.accessTokenId ?? 'issuing…'} · reuse via /access-feed
                </div>
              )}
              <div className="mt-2 font-mono text-[11px] text-slate-500">
                GET /market/listings/{listing.slug}/feed
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="rounded-xl border border-edge/40 bg-panel/30 p-5">
        <h2 className="font-mono text-xs uppercase tracking-widest text-slate-500">
          Recent provenance events
        </h2>
        <div className="mt-4 space-y-3">
          {recentEvents.map((event) => (
            <div
              key={event.id}
              className="flex flex-wrap justify-between gap-2 border-b border-edge/20 pb-3 last:border-b-0"
            >
              <div>
                <div className="text-sm text-slate-200">{event.eventType.replaceAll('_', ' ')}</div>
                <div className="font-mono text-[11px] text-slate-500">
                  {new Date(event.createdAt).toLocaleString()}
                </div>
              </div>
              {event.hcsTxId ? (
                <a
                  href={`https://hashscan.io/testnet/transaction/${encodeURIComponent(event.hcsTxId)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono text-[11px] text-accent hover:underline"
                >
                  HCS {event.hcsStatus} ↗
                </a>
              ) : (
                <span className="font-mono text-[11px] text-slate-500">HCS {event.hcsStatus}</span>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
