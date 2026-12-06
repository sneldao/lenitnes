// In-window (Agentic Markets): autonomous reputation-aware buyer.
// The buyer is deliberately hybrid: an LLM proposes the purchase decision and
// rationale, while deterministic policy verifies affordability, payee, amount,
// and settlement terms before chain execution. The manifest records both sides
// of that boundary plus rejected alternatives and payment/access evidence.
//
// Run: npx tsx scripts/x402-market-orchestrator.ts [--budget-hbar N] [--api URL] [--out PATH]
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import axios from 'axios';
import {
  AccountId,
  Client,
  PrivateKey,
  TokenAssociateTransaction,
  TransferTransaction,
  TransactionId,
  Hbar,
} from '@hashgraph/sdk';
import {
  encodePaymentSignatureHeader,
  decodePaymentRequiredHeader,
  decodePaymentResponseHeader,
} from '@x402/core/http';
import type { PaymentPayload, PaymentRequired } from '@x402/core/types';
import { completeMarketJson, sha256Hex } from './market-llm.js';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BUYER_FILE = path.resolve(__dirname, '../../.x402-market-buyer.json');
const API_BASE = process.argv.includes('--api')
  ? process.argv[process.argv.indexOf('--api') + 1]
  : (process.env.X402_API_BASE ?? `http://localhost:${process.env.API_PORT ?? 4000}`);
const BUDGET_HBAR = Number(
  process.argv.includes('--budget-hbar')
    ? process.argv[process.argv.indexOf('--budget-hbar') + 1]
    : '1',
);
const OUT_PATH = process.argv.includes('--out')
  ? path.resolve(process.argv[process.argv.indexOf('--out') + 1])
  : null;

interface Listing {
  id: string;
  slug: string;
  title: string;
  price_tinybar: string;
  price_hbar: string;
  seller_slug: string;
  seller_name: string;
  seller_payee_account_id: string;
  access_duration_seconds?: number;
  access_token_id?: string | null;
  active: boolean;
}

interface ScoreBreakdown {
  adjudicated: number;
  trades: number;
  freshness: number;
  anchoring: number;
  challenge: number;
  price: number;
  total: number;
}

interface Candidate {
  listing: Listing;
  profile: Record<string, unknown>;
  score: number;
  parts: ScoreBreakdown;
}

function scoreListing(
  l: Listing,
  profile: Record<string, unknown>,
): { score: number; parts: ScoreBreakdown } {
  const rep = (profile.reputation ?? {}) as Record<string, unknown>;
  const facts = (rep.marketplace_facts ?? {}) as Record<string, unknown>;
  const adj = rep.adjudicated_performance as { status?: string } | undefined;
  const adjudicated = adj?.status === 'available' ? 30 : adj?.status === 'unavailable' ? 5 : 0;
  const trades = Math.min(20, Number(facts.settled_trade_count ?? 0) * 5);
  const freshness = facts.last_signal_at ? 10 : 0;
  const anchoring = l.access_token_id ? 10 : 0;
  const resolvedChallenges = Number(facts.resolved_challenge_count ?? 0);
  const correctChallenges = Number(facts.challenge_correct_count ?? 0);
  const challenge =
    resolvedChallenges > 0 ? Math.round((correctChallenges / resolvedChallenges) * 15) : 0;
  const priceHbar = Number(l.price_hbar);
  const price = priceHbar <= 0 ? 0 : Math.max(0, 30 - priceHbar * 100);
  const total = adjudicated + trades + freshness + anchoring + challenge + price;
  return {
    score: total,
    parts: { adjudicated, trades, freshness, anchoring, challenge, price, total },
  };
}

function profileEvidence(profile: Record<string, unknown>): Record<string, unknown> {
  const rep = (profile.reputation ?? {}) as Record<string, unknown>;
  const facts = (rep.marketplace_facts ?? {}) as Record<string, unknown>;
  const adj = (rep.adjudicated_performance ?? {}) as Record<string, unknown>;
  return {
    adjudicated_status: adj.status ?? 'unknown',
    adjudicated_summary: {
      total_trades: adj.total_trades ?? null,
      hit_ratio: adj.hit_ratio ?? null,
      proof_coverage: adj.proof_coverage ?? null,
    },
    marketplace_facts: {
      settled_trade_count: facts.settled_trade_count ?? 0,
      last_signal_at: facts.last_signal_at ?? null,
      active_listing_count: facts.active_listing_count ?? null,
      challenge_count: facts.challenge_count ?? 0,
      resolved_challenge_count: facts.resolved_challenge_count ?? 0,
      challenge_correct_count: facts.challenge_correct_count ?? 0,
      challenge_accuracy: facts.challenge_accuracy ?? null,
    },
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function verifyAccessWithRetries(input: {
  apiBase: string;
  listingSlug: string;
  buyerAccountId: string;
  tokenId: string;
  serial: number;
}): Promise<{ ownership: boolean; reuse: boolean; mirrorOwner: string | null }> {
  let ownership = false;
  let reuse = false;
  let mirrorOwner: string | null = null;
  const mirrorUrl = `https://testnet.mirrornode.hedera.com/api/v1/tokens/${input.tokenId}/nfts/${input.serial}`;
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      const nft = await axios.get(mirrorUrl, { validateStatus: () => true });
      if (nft.status === 200) {
        mirrorOwner = (nft.data as { account_id?: string }).account_id ?? null;
        ownership =
          mirrorOwner === input.buyerAccountId && !(nft.data as { deleted?: boolean }).deleted;
      }
      const access = await axios.get(
        `${input.apiBase}/market/listings/${input.listingSlug}/access-feed`,
        {
          params: { accountId: input.buyerAccountId, serial: input.serial },
          validateStatus: () => true,
        },
      );
      reuse = access.status === 200;
      if (ownership && reuse) break;
    } catch {
      // Mirror/API indexing lag is normal immediately after transfer.
    }
    if (attempt < 9) await sleep(2_500);
  }
  return { ownership, reuse, mirrorOwner };
}

async function main() {
  if (!fs.existsSync(BUYER_FILE)) {
    console.error(`No buyer wallet at ${BUYER_FILE}. Run: npx tsx scripts/market-setup-buyer.ts`);
    process.exit(1);
  }
  const buyer = JSON.parse(fs.readFileSync(BUYER_FILE, 'utf8')) as {
    accountId: string;
    evmAddress: string;
    privateKey: string;
    network: string;
  };
  const budgetTinybar = BigInt(Math.round(BUDGET_HBAR * 100_000_000));
  console.log(`buyer=${buyer.accountId} budget=${BUDGET_HBAR} HBAR api=${API_BASE}`);

  const { data: listings } = await axios.get<Listing[]>(`${API_BASE}/market/listings`);
  const affordable = listings.filter((l) => BigInt(l.price_tinybar) <= budgetTinybar && l.active);
  if (affordable.length === 0) {
    console.error('no affordable active listings under budget');
    process.exit(1);
  }

  const candidates: Candidate[] = [];
  for (const l of affordable) {
    const { data: profile } = await axios.get(`${API_BASE}/market/sellers/${l.seller_slug}`);
    const { score, parts } = scoreListing(l, profile as Record<string, unknown>);
    candidates.push({ listing: l, profile: profile as Record<string, unknown>, score, parts });
    console.log(
      `  ${l.seller_slug}/${l.slug}: price=${l.price_hbar} HBAR deterministic_guardrail_score=${score.toFixed(1)}`,
    );
  }
  const ranked = [...candidates].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return Number(BigInt(a.listing.price_tinybar) - BigInt(b.listing.price_tinybar));
  });
  const deterministicBest = ranked[0];
  if (!deterministicBest) throw new Error('no selection');

  const decisionInput = {
    budget_hbar: BUDGET_HBAR,
    hard_policy: {
      only_active_listings: true,
      max_price_tinybar: budgetTinybar.toString(),
      payee_must_match_listing: true,
      amount_must_match_listing: true,
      deterministic_scores_are_evidence_not_final_authority: true,
    },
    candidates: candidates.map((c) => ({
      seller_slug: c.listing.seller_slug,
      listing_slug: c.listing.slug,
      title: c.listing.title,
      price_hbar: c.listing.price_hbar,
      access_token_id: c.listing.access_token_id ?? null,
      deterministic_guardrail_score: c.score,
      score_components: c.parts,
      evidence: profileEvidence(c.profile),
    })),
  };
  const llm = await completeMarketJson({
    task: 'Choose exactly one intelligence listing for an autonomous buyer agent to purchase. Optimize for verifiable seller performance, evidence freshness, price, and reusable HTS access. You may choose any candidate, but must justify tradeoffs and name the strongest rejected alternative.',
    input: decisionInput,
    schema:
      '{"listing_slug":"market-signals-feed","confidence":0.0,"rationale":"short explanation","key_factors":["factor"],"rejected_alternative":"slug-or-null","rejection_reason":"short explanation"}',
    maxTokens: 450,
  });

  let selected = deterministicBest;
  let llmAccepted = false;
  let selectionRationale = `fallback deterministic score ${deterministicBest.score.toFixed(1)} used because model selection was unavailable or invalid`;
  const modelSlug = typeof llm.output?.listing_slug === 'string' ? llm.output.listing_slug : null;
  if (llm.ok && modelSlug) {
    const modelChoice = candidates.find((c) => c.listing.slug === modelSlug);
    if (modelChoice) {
      selected = modelChoice;
      llmAccepted = true;
      selectionRationale =
        typeof llm.output?.rationale === 'string'
          ? llm.output.rationale
          : 'model selected listing without parseable rationale';
    }
  }

  const decisionInputsHash = sha256Hex(JSON.stringify(decisionInput));
  const rejectedAlternatives = ranked
    .filter((c) => c.listing.slug !== selected.listing.slug)
    .slice(0, 3)
    .map((c) => ({
      seller_slug: c.listing.seller_slug,
      listing_slug: c.listing.slug,
      price_hbar: c.listing.price_hbar,
      deterministic_guardrail_score: c.score,
      model_rejection_reason:
        llm.output?.rejected_alternative === c.listing.slug ? llm.output.rejection_reason : null,
    }));

  console.log(
    `selected ${selected.listing.seller_slug}/${selected.listing.slug} ` +
      `${llmAccepted ? 'by model decision' : 'by deterministic fallback'} ` +
      `(policy: ${selected.listing.price_hbar} <= ${BUDGET_HBAR} HBAR)`,
  );

  // Associate with the HTS collection when the listing issues passes.
  let associationTxId: string | null = null;
  if (selected.listing.access_token_id) {
    const buyerKey = PrivateKey.fromString(buyer.privateKey);
    const client = Client.forTestnet();
    client.setOperator(AccountId.fromString(buyer.accountId), buyerKey);
    try {
      const assoc = await new TokenAssociateTransaction()
        .setAccountId(buyer.accountId)
        .setTokenIds([selected.listing.access_token_id])
        .setMaxTransactionFee(new Hbar(2))
        .execute(client);
      await assoc.getReceipt(client);
      associationTxId = assoc.transactionId.toString();
      console.log(`associated ${selected.listing.access_token_id}: ${associationTxId}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes('TOKEN_ALREADY_ASSOCIATED')) throw err;
      console.log('already associated — continuing');
    } finally {
      client.close();
    }
  }

  // x402 payment (exact-hedera). Deterministic policy checks the server terms.
  const feedUrl = `${API_BASE}/market/listings/${selected.listing.slug}/feed`;
  const challenge = await axios.get(feedUrl, { validateStatus: () => true });
  if (challenge.status !== 402) throw new Error(`expected 402, got ${challenge.status}`);
  const paymentRequired = decodePaymentRequiredHeader(
    challenge.headers['payment-required'],
  ) as PaymentRequired;
  const req = paymentRequired.accepts[0];
  const ref = req.extra?.paymentReference as string;
  const amountTinybar = BigInt(req.amount);
  if (req.payTo !== selected.listing.seller_payee_account_id)
    throw new Error(`payee mismatch: ${req.payTo} vs ${selected.listing.seller_payee_account_id}`);
  if (amountTinybar !== BigInt(selected.listing.price_tinybar))
    throw new Error('server-derived terms violated: amount differs from listing');

  const buyerKey = PrivateKey.fromString(buyer.privateKey);
  const buyerId = AccountId.fromString(buyer.accountId);
  const client = Client.forTestnet();
  client.setOperator(buyerId, buyerKey);
  const tx = new TransferTransaction()
    .setTransactionId(TransactionId.generate(buyerId))
    .addHbarTransfer(buyerId, Hbar.fromTinybars(Number(-amountTinybar)))
    .addHbarTransfer(AccountId.fromString(req.payTo), Hbar.fromTinybars(Number(amountTinybar)))
    .setTransactionMemo(ref);
  await tx.freezeWith(client);
  await tx.sign(buyerKey);
  const signedHex = Buffer.from(await tx.toBytesAsync()).toString('hex');
  const txId = tx.transactionId?.toString() ?? '';
  const payload: PaymentPayload = {
    x402Version: 2,
    accepted: req,
    payload: { signedTransaction: signedHex, transactionId: txId, payer: buyerId.toString() },
  };
  const paid = await axios.get(feedUrl, {
    validateStatus: () => true,
    headers: { 'PAYMENT-SIGNATURE': encodePaymentSignatureHeader(payload) },
  });
  if (paid.status !== 200) {
    console.error(paid.status, JSON.stringify(paid.data).slice(0, 500));
    throw new Error('payment failed');
  }
  const settlement = decodePaymentResponseHeader(paid.headers['payment-response']);
  const hbarTxId = (settlement?.transaction ?? txId) as string;
  const hcsTxId = (settlement?.extra?.hcsTxId ?? null) as string | null;
  console.log(`settled: ${hbarTxId} hcs=${hcsTxId}`);
  const accessGrant =
    (paid.data as { access_grant?: { token_id?: string; serial_number?: number } }).access_grant ??
    null;
  client.close();

  // Verify NFT ownership + reuse access-feed without a second payment. Mirror
  // indexing lags the transfer, so poll before writing the canonical manifest.
  let accessOk = false;
  let reuseOk = false;
  let mirrorOwner: string | null = null;
  if (accessGrant?.token_id && accessGrant.serial_number) {
    const verification = await verifyAccessWithRetries({
      apiBase: API_BASE,
      listingSlug: selected.listing.slug,
      buyerAccountId: buyer.accountId,
      tokenId: accessGrant.token_id,
      serial: accessGrant.serial_number,
    });
    accessOk = verification.ownership;
    reuseOk = verification.reuse;
    mirrorOwner = verification.mirrorOwner;
    console.log(`nft owner=${mirrorOwner} ok=${accessOk}; access-feed reuse ok=${reuseOk}`);
  }

  const contentHash =
    '0x' + crypto.createHash('sha256').update(JSON.stringify(paid.data)).digest('hex');
  const manifest = {
    manifest_version: 2,
    created_at: new Date().toISOString(),
    buyer_account_id: buyer.accountId,
    buyer_evm_address: buyer.evmAddress,
    seller_slug: selected.listing.seller_slug,
    listing_slug: selected.listing.slug,
    seller_id: (selected.profile as { seller?: { id?: string } })?.seller?.id ?? null,
    listing_id: selected.listing.id,
    budget_hbar: BUDGET_HBAR,
    decision_policy: 'llm_proposes_deterministic_policy_clamps',
    decision_inputs_hash: decisionInputsHash,
    score_components: selected.parts,
    deterministic_guardrail_rank:
      ranked.findIndex((c) => c.listing.slug === selected.listing.slug) + 1,
    selection_rationale: selectionRationale,
    rejected_alternatives: rejectedAlternatives,
    llm_decision: {
      accepted: llmAccepted,
      provider: llm.provider,
      model: llm.model,
      input_hash: llm.input_hash,
      output_hash: llm.output_hash,
      output: llm.output,
      cost_usd: llm.cost_usd,
      error: llm.error,
    },
    x402_payment_reference: ref,
    hbar_transfer_tx_id: hbarTxId,
    hcs_receipt_tx_id: hcsTxId,
    association_tx_id: associationTxId,
    access_token_id: accessGrant?.token_id ?? null,
    access_serial: accessGrant?.serial_number ?? null,
    access_ownership_verified: accessOk,
    access_reuse_verified: reuseOk,
    access_mirror_owner: mirrorOwner,
    content_hash: contentHash,
    verification_urls: {
      hashscan_transfer: `https://hashscan.io/testnet/transaction/${hbarTxId}`,
      hashscan_receipt: hcsTxId ? `https://hashscan.io/testnet/transaction/${hcsTxId}` : null,
      mirror_nft:
        accessGrant?.token_id && accessGrant.serial_number
          ? `https://testnet.mirrornode.hedera.com/api/v1/tokens/${accessGrant.token_id}/nfts/${accessGrant.serial_number}`
          : null,
    },
  };

  const outPath = OUT_PATH ?? path.resolve(process.cwd(), `../buyer-manifest-${Date.now()}.json`);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2));
  console.log(`manifest → ${outPath}`);

  try {
    const { data } = await axios.post(`${API_BASE}/market/manifests`, { manifest });
    console.log(`buyer_manifest event: ${data.market_event_id}`);
  } catch (err) {
    console.log(
      'manifest event post failed (non-fatal):',
      err instanceof Error ? err.message : err,
    );
  }
}

main().catch((err) => {
  console.error('market-orchestrator: fatal', err?.response?.data ?? err);
  process.exit(1);
});
