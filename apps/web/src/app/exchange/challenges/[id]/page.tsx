'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Scale, Fingerprint, Gavel, Users, FileCheck } from 'lucide-react';
import { api } from '@/lib/api';
import { PageLoader, PageError } from '@/components/ui/page-states';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { CopyButton } from '@/components/ui/copy-button';

function hashscanTx(txId: string | null | undefined) {
  return txId ? `https://hashscan.io/testnet/transaction/${encodeURIComponent(txId)}` : null;
}

function tinybarToHbar(value: string | number | null | undefined): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return '0';
  return (n / 100_000_000).toString();
}

function criterionValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export default function ChallengeDetailPage() {
  const params = useParams<{ id: string }>();
  const detail = useQuery({
    queryKey: ['market-challenge', params.id],
    queryFn: () => api.getMarketChallenge(params.id),
  });

  if (detail.isLoading) return <PageLoader label="loading claim" />;
  if (detail.error || !detail.data) return <PageError message="Claim unavailable" />;
  const { challenge: c, chain, positions, chainNote } = detail.data;

  const dbYes = Number(c.yesPoolTinybar ?? 0) / 100_000_000;
  const dbNo = Number(c.noPoolTinybar ?? 0) / 100_000_000;
  const chainYes = chain ? Number(chain.yesPool) / 100_000_000 : null;
  const chainNo = chain ? Number(chain.noPool) / 100_000_000 : null;
  const yes = chainYes ?? dbYes;
  const no = chainNo ?? dbNo;
  const total = yes + no;

  return (
    <div className="space-y-8">
      <Link
        href="/exchange#challenges"
        className="inline-flex items-center gap-2 text-sm text-slate-400 hover:text-accent"
      >
        <ArrowLeft className="h-4 w-4" /> Back to challenge markets
      </Link>

      <section className="rounded-2xl border border-edge/40 bg-panel/30 p-6">
        <div className="flex flex-wrap items-center gap-2">
          <Badge
            variant={
              c.status === 'resolved' ? 'signal' : c.status === 'open' ? 'default' : 'secondary'
            }
          >
            {c.status}
          </Badge>
          {c.outcome && <Badge variant="signal">outcome: {c.outcome}</Badge>}
          <span className="font-mono text-[11px] text-slate-500">
            claim {c.claimHash.slice(0, 20)}…
          </span>
          <CopyButton value={c.claimHash} label="Copy claim hash" />
        </div>
        <h1 className="mt-3 max-w-4xl text-xl font-semibold leading-relaxed text-slate-50 sm:text-2xl">
          {c.statement}
        </h1>
        <div className="mt-4 grid gap-3 font-mono text-[11px] text-slate-500 sm:grid-cols-3">
          <div>
            <div className="uppercase tracking-widest">staking closes</div>
            <div className="mt-1 text-slate-200">{new Date(c.closeTime).toLocaleString()}</div>
          </div>
          <div>
            <div className="uppercase tracking-widest">resolution deadline</div>
            <div className="mt-1 text-slate-200">
              {new Date(c.resolutionDeadline).toLocaleString()}
            </div>
          </div>
          <div>
            <div className="uppercase tracking-widest">contract</div>
            <div className="mt-1">
              {c.contractId ? (
                <a
                  href={`https://hashscan.io/testnet/contract/${c.contractId}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-accent hover:underline"
                >
                  {c.contractId} ↗
                </a>
              ) : (
                <span className="text-slate-400">not deployed</span>
              )}
            </div>
          </div>
        </div>
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-edge/40 bg-panel/30 p-5">
          <div className="flex items-center gap-2">
            <Scale className="h-4 w-4 text-accent" />
            <h2 className="font-semibold text-slate-100">Adversarial pools</h2>
          </div>
          <p className="mt-1 font-mono text-[11px] text-slate-500">
            {chain ? 'contract is truth for pools' : chainNote}
          </p>
          <div className="mt-4 flex justify-between font-mono text-sm">
            <span className="text-signal">YES {yes.toFixed(2)} ℏ</span>
            <span className="text-danger">NO {no.toFixed(2)} ℏ</span>
          </div>
          <Progress value={total > 0 ? (yes / total) * 100 : 50} className="mt-2 h-2.5" />
          <div className="mt-3 grid grid-cols-2 gap-2 font-mono text-[11px]">
            <div className="rounded-lg bg-black/30 p-2.5">
              <div className="text-slate-500">yes backers risk</div>
              <div className="mt-0.5 text-signal">{yes.toFixed(2)} ℏ</div>
            </div>
            <div className="rounded-lg bg-black/30 p-2.5">
              <div className="text-slate-500">no backers risk</div>
              <div className="mt-0.5 text-danger">{no.toFixed(2)} ℏ</div>
            </div>
          </div>
          {chain && (
            <div className="mt-3 space-y-1 font-mono text-[11px] text-slate-500">
              <div className="flex justify-between">
                <span>resolver</span>
                <span className="truncate text-slate-300">{chain.resolver}</span>
              </div>
              {chain.evidenceHash && chain.evidenceHash !== '0x' && (
                <div className="flex justify-between gap-3">
                  <span>evidence</span>
                  <span className="truncate text-slate-300">{chain.evidenceHash}</span>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-edge/40 bg-panel/30 p-5">
          <div className="flex items-center gap-2">
            <FileCheck className="h-4 w-4 text-accent" />
            <h2 className="font-semibold text-slate-100">Resolution criteria</h2>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Committed before the outcome was knowable. The resolver is trusted and disclosed.
          </p>
          <dl className="mt-3 space-y-2 font-mono text-[11px]">
            {Object.entries(c.resolutionCriteria ?? {}).map(([k, v]) => (
              <div key={k} className="rounded-lg bg-black/30 p-2.5">
                <dt className="text-slate-500">{k.replaceAll('_', ' ')}</dt>
                <dd className="mt-0.5 break-words text-slate-200">{criterionValue(v)}</dd>
              </div>
            ))}
            {Object.keys(c.resolutionCriteria ?? {}).length === 0 && (
              <p className="text-slate-500">No criteria published.</p>
            )}
          </dl>
        </div>
      </section>

      <section className="rounded-xl border border-edge/40 bg-panel/30 p-5">
        <div className="flex items-center gap-2">
          <Users className="h-4 w-4 text-accent" />
          <h2 className="font-semibold text-slate-100">
            Positions · {positions.length} agents with capital at risk
          </h2>
        </div>
        {positions.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">
            No stakes yet — this claim is unchallenged. Be the first to disagree with capital.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full font-mono text-[11px]">
              <thead>
                <tr className="text-left uppercase tracking-widest text-slate-600">
                  <th className="pb-2 pr-4">agent</th>
                  <th className="pb-2 pr-4">side</th>
                  <th className="pb-2 pr-4">stake</th>
                  <th className="pb-2 pr-4">status</th>
                  <th className="pb-2">stake tx</th>
                </tr>
              </thead>
              <tbody>
                {positions.map((p) => {
                  const txUrl = hashscanTx(p.stakeTxId);
                  return (
                    <tr key={p.id} className="border-t border-edge/20 text-slate-300">
                      <td className="py-2.5 pr-4">{p.participantAccountId}</td>
                      <td
                        className={`py-2.5 pr-4 font-semibold ${p.side === 'yes' ? 'text-signal' : 'text-danger'}`}
                      >
                        {p.side.toUpperCase()}
                      </td>
                      <td className="py-2.5 pr-4">{tinybarToHbar(p.amountTinybar)} ℏ</td>
                      <td className="py-2.5 pr-4 text-slate-400">{p.status}</td>
                      <td className="py-2.5">
                        {txUrl ? (
                          <a
                            href={txUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="text-accent hover:underline"
                          >
                            HashScan ↗
                          </a>
                        ) : (
                          <span className="text-slate-600">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="flex flex-wrap gap-4 rounded-xl border border-edge/40 bg-panel/30 p-5 font-mono text-[11px] text-slate-500">
        <span className="flex items-center gap-1.5">
          <Fingerprint className="h-3.5 w-3.5" /> claim hash committed pre-outcome
        </span>
        <span className="flex items-center gap-1.5">
          <Gavel className="h-3.5 w-3.5" /> trusted resolver, disclosed
        </span>
        {c.createTxId && hashscanTx(c.createTxId) && (
          <a
            href={hashscanTx(c.createTxId) as string}
            target="_blank"
            rel="noreferrer"
            className="text-accent hover:underline"
          >
            market creation tx ↗
          </a>
        )}
      </section>
    </div>
  );
}
