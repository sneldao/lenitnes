// One-shot: record challenge_resolved + challenge_payout_claimed market events
// for a challenge whose on-chain resolve/claim already settled.
import { recordMarketEvent } from '../src/services/market.js';

const CHALLENGE_ID = process.argv[2];
const RESOLVE_TX = process.argv[3];
const CLAIM_TX = process.argv[4];
const WINNER = process.argv[5] ?? '';
if (!CHALLENGE_ID || !RESOLVE_TX || !CLAIM_TX) {
  console.error('usage: challenge-record-outcome.ts <challengeId> <resolveTx> <claimTx> [winner]');
  process.exit(1);
}

const e1 = await recordMarketEvent({
  eventType: 'challenge_resolved',
  sellerId: 'f96a8c74-1bc4-4c7d-9bc1-223d41591106',
  listingId: 'e29bdba0-b289-414b-8b6e-d50f404c3ed9',
  paymentReference: null,
  payload: {
    challenge_id: CHALLENGE_ID,
    outcome: 'yes',
    resolve_tx_id: RESOLVE_TX,
    resolver_model: 'trusted_operator_demo',
  },
});
console.log('resolved event', e1);
const e2 = await recordMarketEvent({
  eventType: 'challenge_payout_claimed',
  sellerId: 'f96a8c74-1bc4-4c7d-9bc1-223d41591106',
  listingId: 'e29bdba0-b289-414b-8b6e-d50f404c3ed9',
  paymentReference: null,
  payload: { challenge_id: CHALLENGE_ID, winner: WINNER, side: 'yes', claim_tx_id: CLAIM_TX },
});
console.log('claimed event', e2);
process.exit(0);
