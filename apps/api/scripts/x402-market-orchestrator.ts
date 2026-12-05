// In-window (Agentic Markets): autonomous reputation-aware buyer.
// Beyond x402-agent-payer.ts (which only pays a given path): this agent
// discovers sellers, scores listings deterministically, selects under a
// hard budget, associates the HTS collection, pays via x402, verifies the
// issued access credential, reuses it without a second payment, and emits
// a machine-readable purchase manifest (HCS-anchored).
//
// Run: npx tsx scripts/x402-market-orchestrator.ts [--budget-hbar N] [--api URL]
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
  price: number;
  total: number;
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
  const priceHbar = Number(l.price_hbar);
  const price = priceHbar <= 0 ? 0 : Math.max(0, 30 - priceHbar * 100);
  const total = adjudicated + trades + freshness + anchoring + price;
  return { score: total, parts: { adjudicated, trades, freshness, anchoring, price, total } };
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

  let best: Listing | null = null;
  let bestScore = -1;
  let bestParts: ScoreBreakdown | null = null;
  let bestProfile: Record<string, unknown> | null = null;
  for (const l of affordable) {
    const { data: profile } = await axios.get(`${API_BASE}/market/sellers/${l.seller_slug}`);
    const { score, parts } = scoreListing(l, profile as Record<string, unknown>);
    console.log(
      `  ${l.seller_slug}/${l.slug}: price=${l.price_hbar} HBAR score=${score.toFixed(1)} ${JSON.stringify(parts)}`,
    );
    if (
      score > bestScore ||
      (score === bestScore && BigInt(l.price_tinybar) < BigInt(best?.price_tinybar ?? '0'))
    ) {
      best = l;
      bestScore = score;
      bestParts = parts;
      bestProfile = profile as Record<string, unknown>;
    }
  }
  if (!best || !bestParts) throw new Error('no selection');
  const decisionInputsHash =
    '0x' +
    crypto
      .createHash('sha256')
      .update(JSON.stringify({ listings: affordable.map((l) => l.slug), parts: bestParts }))
      .digest('hex');
  console.log(
    `selected ${best.seller_slug}/${best.slug} score=${bestScore.toFixed(1)} (budget enforced: ${best.price_hbar} <= ${BUDGET_HBAR})`,
  );

  // Associate with the HTS collection when the listing issues passes.
  let associationTxId: string | null = null;
  if (best.access_token_id) {
    const buyerKey = PrivateKey.fromString(buyer.privateKey);
    const client = Client.forTestnet();
    client.setOperator(AccountId.fromString(buyer.accountId), buyerKey);
    try {
      const assoc = await new TokenAssociateTransaction()
        .setAccountId(buyer.accountId)
        .setTokenIds([best.access_token_id])
        .setMaxTransactionFee(new Hbar(2))
        .execute(client);
      await assoc.getReceipt(client);
      associationTxId = assoc.transactionId.toString();
      console.log(`associated ${best.access_token_id}: ${associationTxId}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes('TOKEN_ALREADY_ASSOCIATED')) throw err;
      console.log('already associated — continuing');
    } finally {
      client.close();
    }
  }

  // x402 payment (same exact-hedera mechanics as the single-purpose payer).
  const feedUrl = `${API_BASE}/market/listings/${best.slug}/feed`;
  const challenge = await axios.get(feedUrl, { validateStatus: () => true });
  if (challenge.status !== 402) throw new Error(`expected 402, got ${challenge.status}`);
  const paymentRequired = decodePaymentRequiredHeader(
    challenge.headers['payment-required'],
  ) as PaymentRequired;
  const req = paymentRequired.accepts[0];
  const ref = req.extra?.paymentReference as string;
  const amountTinybar = BigInt(req.amount);
  if (req.payTo !== best.seller_payee_account_id)
    throw new Error(`payee mismatch: ${req.payTo} vs ${best.seller_payee_account_id}`);
  if (amountTinybar !== BigInt(best.price_tinybar))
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

  // Verify NFT ownership + reuse access-feed without a second payment.
  let accessOk = false;
  let reuseOk = false;
  if (accessGrant?.token_id && accessGrant.serial_number) {
    const mirrorUrl = `https://testnet.mirrornode.hedera.com/api/v1/tokens/${accessGrant.token_id}/nfts/${accessGrant.serial_number}`;
    const nft = (await axios.get(mirrorUrl)).data as { account_id?: string; deleted?: boolean };
    accessOk = nft.account_id === buyer.accountId && !nft.deleted;
    console.log(`nft ownership: ${nft.account_id} (buyer=${buyer.accountId}) ok=${accessOk}`);
    const reuse = await axios.get(`${API_BASE}/market/listings/${best.slug}/access-feed`, {
      params: { accountId: buyer.accountId, serial: accessGrant.serial_number },
      validateStatus: () => true,
    });
    reuseOk = reuse.status === 200;
    console.log(`access-feed reuse: HTTP ${reuse.status} ok=${reuseOk}`);
  }

  const contentHash =
    '0x' + crypto.createHash('sha256').update(JSON.stringify(paid.data)).digest('hex');
  const manifest = {
    manifest_version: 1,
    created_at: new Date().toISOString(),
    buyer_account_id: buyer.accountId,
    buyer_evm_address: buyer.evmAddress,
    seller_slug: best.seller_slug,
    listing_slug: best.slug,
    seller_id: (bestProfile as { seller?: { id?: string } })?.seller?.id ?? null,
    listing_id: best.id,
    budget_hbar: BUDGET_HBAR,
    decision_inputs_hash: decisionInputsHash,
    score_components: bestParts,
    selection_rationale: `highest deterministic score ${bestScore.toFixed(1)} among ${affordable.length} affordable listings`,
    x402_payment_reference: ref,
    hbar_transfer_tx_id: hbarTxId,
    hcs_receipt_tx_id: hcsTxId,
    association_tx_id: associationTxId,
    access_token_id: accessGrant?.token_id ?? null,
    access_serial: accessGrant?.serial_number ?? null,
    access_ownership_verified: accessOk,
    access_reuse_verified: reuseOk,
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

  const outPath = path.resolve(process.cwd(), `../buyer-manifest-${Date.now()}.json`);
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
  client.close();
}

main().catch((err) => {
  console.error('market-orchestrator: fatal', err?.response?.data ?? err);
  process.exit(1);
});
