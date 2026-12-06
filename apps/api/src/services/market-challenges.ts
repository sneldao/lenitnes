// In-window (Agentic Markets): challenge staking over challengeable seller claims.
// One binary parimutuel market per claim (SignalChallengeMarket.sol): agents stake
// HBAR YES/NO, a trusted resolver settles (disclosed), winners pull pro-rata.
// DB is the index; the contract is chain truth for pools/outcome.
import crypto from 'node:crypto';
import { Interface } from 'ethers';
import { query } from '../db/pool.js';
import { config } from '../config.js';
import { logger } from '../logger.js';
import { notarizeMarketEvent } from './market.js';
import {
  contractTransferAmount,
  verifySuccessfulContractTransaction,
  waitForHederaTransaction,
} from './hedera-mirror.js';

export interface ChallengeRow {
  id: string;
  seller_id: string | null;
  listing_id: string | null;
  seller_signal_id: string | null;
  claim_hash: string;
  statement: string;
  resolution_criteria: Record<string, unknown>;
  close_time: string;
  resolution_deadline: string;
  contract_id: string | null;
  contract_address: string | null;
  create_tx_id: string | null;
  status: string;
  outcome: string | null;
  /** Pool aggregates (list view only): present when listed, absent on legacy selects. */
  yes_pool_tinybar?: string;
  no_pool_tinybar?: string;
  position_count?: number;
}

export interface ChallengePositionRow {
  id: string;
  challenge_id: string;
  participant_account_id: string;
  side: string;
  amount_tinybar: string;
  stake_tx_id: string | null;
  status: string;
}

/** Canonical claim hash: sha256 of recursively key-sorted criteria JSON.
 *  (A JSON.stringify replacer *array* would drop nested keys — sort recursively.) */
export function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map((k) => [k, canonicalize((value as Record<string, unknown>)[k])]),
    );
  }
  return value;
}

export function canonicalClaimHash(resolutionCriteria: Record<string, unknown>): string {
  const normalized = JSON.stringify(canonicalize(resolutionCriteria));
  return '0x' + crypto.createHash('sha256').update(normalized).digest('hex');
}

const CHALLENGE_ABI = [
  'function createMarket(bytes32 claimHash, uint64 closeTime, uint64 resolutionDeadline)',
  'function backYes(bytes32 claimHash) payable',
  'function backNo(bytes32 claimHash) payable',
  'function resolve(bytes32 claimHash, uint8 outcome, bytes32 evidenceHash)',
  'function expireUnresolved(bytes32 claimHash)',
  'function claim(bytes32 claimHash)',
  'function getMarket(bytes32 claimHash) view returns (bool,uint64,uint64,uint256,uint256,uint8,bytes32,address)',
];

export function challengeInterface(): Interface {
  return new Interface(CHALLENGE_ABI);
}

export function encodeCreateMarket(
  claimHash: string,
  closeTime: number,
  resolutionDeadline: number,
): string {
  return challengeInterface().encodeFunctionData('createMarket', [
    claimHash,
    closeTime,
    resolutionDeadline,
  ]);
}

export function encodeStake(claimHash: string, side: 'yes' | 'no'): string {
  return challengeInterface().encodeFunctionData(side === 'yes' ? 'backYes' : 'backNo', [
    claimHash,
  ]);
}

async function insertEvent(input: {
  eventType: string;
  sellerId?: string | null;
  listingId?: string | null;
  sellerSignalId?: string | null;
  paymentReference?: string | null;
  payload?: Record<string, unknown>;
}): Promise<string> {
  const { rows } = await query<{ id: string }>(
    `INSERT INTO market_events (event_type, seller_id, listing_id, seller_signal_id, payment_reference, payload)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [
      input.eventType,
      input.sellerId ?? null,
      input.listingId ?? null,
      input.sellerSignalId ?? null,
      input.paymentReference ?? null,
      input.payload ?? {},
    ],
  );
  return rows[0].id;
}

export async function createChallenge(input: {
  sellerId: string | null;
  listingId: string | null;
  sellerSignalId: string | null;
  statement: string;
  resolutionCriteria: Record<string, unknown>;
  closeTime: string;
  resolutionDeadline: string;
}): Promise<{ challenge: ChallengeRow; eventId: string }> {
  const claimHash = canonicalClaimHash(input.resolutionCriteria);
  const close = new Date(input.closeTime);
  const deadline = new Date(input.resolutionDeadline);
  if (!(close.getTime() > Date.now()) || !(deadline.getTime() > close.getTime())) {
    throw new Error('bad_window');
  }
  const { rows } = await query<ChallengeRow>(
    `INSERT INTO market_challenges
       (seller_id, listing_id, seller_signal_id, claim_hash, statement, resolution_criteria,
        close_time, resolution_deadline, contract_id, contract_address, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'open')
     RETURNING *`,
    [
      input.sellerId,
      input.listingId,
      input.sellerSignalId,
      claimHash,
      input.statement,
      input.resolutionCriteria,
      close.toISOString(),
      deadline.toISOString(),
      config.marketAccess.contractId || null,
      config.marketAccess.contractAddress || null,
    ],
  );
  const challenge = rows[0];
  const eventId = await insertEvent({
    eventType: 'challenge_created',
    sellerId: input.sellerId,
    listingId: input.listingId,
    sellerSignalId: input.sellerSignalId,
    payload: {
      challenge_id: challenge.id,
      claim_hash: claimHash,
      statement: input.statement,
      close_time: close.toISOString(),
      resolution_deadline: deadline.toISOString(),
      contract_id: challenge.contract_id,
      resolver: config.marketAccess.resolverAccountId,
      resolver_model: 'trusted_operator_demo',
    },
  });
  try {
    const { notarizeMarketEvent } = await import('./market.js');
    await notarizeMarketEvent(eventId);
  } catch (err) {
    logger.warn({ err, eventId }, 'challenge event notarization failed');
  }
  return { challenge, eventId };
}

const CHALLENGE_POOL_SELECT = `
  SELECT c.*,
         COALESCE(p.yes_pool_tinybar, 0)::text AS yes_pool_tinybar,
         COALESCE(p.no_pool_tinybar, 0)::text AS no_pool_tinybar,
         COALESCE(p.position_count, 0)::int AS position_count
    FROM market_challenges c
    LEFT JOIN LATERAL (
      SELECT SUM(amount_tinybar) FILTER (WHERE side = 'yes' AND status <> 'failed') AS yes_pool_tinybar,
             SUM(amount_tinybar) FILTER (WHERE side = 'no' AND status <> 'failed') AS no_pool_tinybar,
             COUNT(*) FILTER (WHERE status <> 'failed')::int AS position_count
        FROM market_challenge_positions pos
       WHERE pos.challenge_id = c.id
    ) p ON true
`;

export async function listChallenges(status?: string): Promise<ChallengeRow[]> {
  const { rows } = await query<ChallengeRow>(
    status
      ? `${CHALLENGE_POOL_SELECT} WHERE c.status = $1 ORDER BY c.created_at DESC`
      : `${CHALLENGE_POOL_SELECT} ORDER BY c.created_at DESC`,
    status ? [status] : [],
  );
  return rows;
}

export async function getChallenge(id: string): Promise<ChallengeRow | null> {
  const { rows } = await query<ChallengeRow>(`SELECT * FROM market_challenges WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

export async function recordPosition(input: {
  challengeId: string;
  participantAccountId: string;
  participantEvmAddress?: string | null;
  side: 'yes' | 'no';
  amountTinybar: bigint;
  stakeTxId: string;
  decision?: Record<string, unknown> | null;
}): Promise<{ position: ChallengePositionRow; eventId: string }> {
  const challenge = await getChallenge(input.challengeId);
  if (!challenge) throw new Error('challenge_not_found');
  if (challenge.status !== 'open') throw new Error('challenge_not_open');
  if (new Date(challenge.close_time).getTime() <= Date.now()) throw new Error('staking_closed');
  const min = BigInt(config.marketAccess.minStakeTinybar ?? 100_000);
  if (input.amountTinybar < min) throw new Error('stake_below_minimum');
  const contractId = config.marketAccess.contractId;
  if (!contractId) throw new Error('chain_index_unconfigured');

  // The DB is an index, not chain truth. Verify the reported HAPI contract
  // call against the mirror node before accepting the position: successful
  // call to the configured contract, paid by the claimed participant, with
  // exactly the declared stake amount transferred into the contract.
  const mirrorTx = await waitForHederaTransaction(input.stakeTxId);
  const verifyError = verifySuccessfulContractTransaction({
    tx: mirrorTx,
    txId: input.stakeTxId,
    contractId,
    participantAccountId: input.participantAccountId,
  });
  if (verifyError) throw new Error(verifyError);
  const contractCredit = contractTransferAmount(mirrorTx!, contractId);
  if (BigInt(contractCredit) !== input.amountTinybar) throw new Error('stake_amount_mismatch');

  const { rows } = await query<ChallengePositionRow>(
    `INSERT INTO market_challenge_positions
       (challenge_id, participant_account_id, participant_evm_address, side, amount_tinybar, stake_tx_id, status, metadata)
     VALUES ($1,$2,$3,$4,$5,$6,'confirmed',$7)
     ON CONFLICT (challenge_id, participant_account_id, side, stake_tx_id) DO NOTHING
     RETURNING *`,
    [
      input.challengeId,
      input.participantAccountId,
      input.participantEvmAddress ?? null,
      input.side,
      input.amountTinybar.toString(),
      input.stakeTxId,
      input.decision ? { llm_decision: input.decision } : {},
    ],
  );
  const position = rows[0];
  if (!position) throw new Error('duplicate_position');
  const eventId = await insertEvent({
    eventType: 'challenge_position_staked',
    sellerId: challenge.seller_id,
    listingId: challenge.listing_id,
    payload: {
      challenge_id: challenge.id,
      claim_hash: challenge.claim_hash,
      side: input.side,
      amount_tinybar: input.amountTinybar.toString(),
      stake_tx_id: input.stakeTxId,
      participant: input.participantAccountId,
      verification: 'mirror_transaction_verified',
      llm_decision: input.decision ?? null,
    },
  });
  await notarizeMarketEvent(eventId).catch((err) =>
    logger.warn({ err, eventId }, 'position event notarization failed'),
  );
  return { position, eventId };
}

/** Read pool/outcome state from the contract via JSON-RPC (read-only). */
export async function readMarketState(claimHash: string): Promise<{
  exists: boolean;
  closeTime: number;
  resolutionDeadline: number;
  yesPool: string;
  noPool: string;
  outcome: number;
  evidenceHash: string;
  resolver: string;
} | null> {
  const rpcUrl = config.marketAccess.evmRpcUrl;
  const address = config.marketAccess.contractAddress;
  if (!rpcUrl || !address) return null;
  const data = challengeInterface().encodeFunctionData('getMarket', [claimHash]);
  const body = {
    jsonrpc: '2.0',
    id: 1,
    method: 'eth_call',
    params: [{ to: address, data }, 'latest'],
  };
  const res = await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`rpc_unavailable:${res.status}`);
  const json = (await res.json()) as { result?: string; error?: { message?: string } };
  if (json.error || !json.result) throw new Error(`rpc_error:${json.error?.message ?? 'empty'}`);
  const [exists, closeTime, resolutionDeadline, yesPool, noPool, outcome, evidenceHash, resolver] =
    challengeInterface().decodeFunctionResult('getMarket', json.result) as unknown as [
      boolean,
      bigint,
      bigint,
      bigint,
      bigint,
      bigint,
      string,
      string,
    ];
  return {
    exists,
    closeTime: Number(closeTime),
    resolutionDeadline: Number(resolutionDeadline),
    yesPool: yesPool.toString(),
    noPool: noPool.toString(),
    outcome: Number(outcome),
    evidenceHash,
    resolver,
  };
}

export async function indexChallengeCreateTransaction(input: {
  challengeId: string;
  createTxId: string;
  creatorAccountId: string;
}): Promise<{ challenge: ChallengeRow; chainExists: boolean }> {
  const challenge = await getChallenge(input.challengeId);
  if (!challenge) throw new Error('challenge_not_found');
  const chain = await readMarketState(challenge.claim_hash);
  if (!chain?.exists) throw new Error('chain_market_not_found');
  const contractId = config.marketAccess.contractId;
  if (!contractId) throw new Error('chain_index_unconfigured');
  const mirrorTx = await waitForHederaTransaction(input.createTxId, 5, 1_500);
  const verifyError = verifySuccessfulContractTransaction({
    tx: mirrorTx,
    txId: input.createTxId,
    contractId,
    participantAccountId: input.creatorAccountId,
  });
  if (verifyError) throw new Error(verifyError);
  await query(`UPDATE market_challenges SET create_tx_id = $2, updated_at = now() WHERE id = $1`, [
    input.challengeId,
    input.createTxId,
  ]);
  const updated = await getChallenge(input.challengeId);
  return { challenge: updated!, chainExists: true };
}

export async function recordChainResolution(input: {
  challengeId: string;
  resolveTxId: string;
  resolverAccountId: string;
  evidence?: Record<string, unknown> | null;
}): Promise<{ outcome: 'yes' | 'no' | 'invalid'; evidenceHash: string; eventId: string | null }> {
  const challenge = await getChallenge(input.challengeId);
  if (!challenge) throw new Error('challenge_not_found');
  const chain = await readMarketState(challenge.claim_hash);
  if (!chain?.exists) throw new Error('chain_market_not_found');
  if (chain.outcome === 0) throw new Error('chain_market_unresolved');
  const contractId = config.marketAccess.contractId;
  if (!contractId) throw new Error('chain_index_unconfigured');
  const mirrorTx = await waitForHederaTransaction(input.resolveTxId, 5, 1_500);
  const verifyError = verifySuccessfulContractTransaction({
    tx: mirrorTx,
    txId: input.resolveTxId,
    contractId,
    participantAccountId: input.resolverAccountId,
  });
  if (verifyError) throw new Error(verifyError);

  const outcome = chain.outcome === 1 ? 'yes' : chain.outcome === 2 ? 'no' : 'invalid';
  if (challenge.status !== 'resolved' || challenge.outcome !== outcome) {
    await markResolved({
      challengeId: input.challengeId,
      outcome,
      evidenceHash: chain.evidenceHash,
      resolveTxId: input.resolveTxId,
    });
  }
  let eventId: string | null = null;
  const { rows: existing } = await query<{ id: string }>(
    `SELECT id FROM market_events
      WHERE event_type = 'challenge_resolved'
        AND payload->>'challenge_id' = $1
      LIMIT 1`,
    [input.challengeId],
  );
  if (existing[0]) {
    eventId = existing[0].id;
  } else {
    eventId = await insertEvent({
      eventType: 'challenge_resolved',
      sellerId: challenge.seller_id,
      listingId: challenge.listing_id,
      sellerSignalId: challenge.seller_signal_id,
      payload: {
        challenge_id: challenge.id,
        claim_hash: challenge.claim_hash,
        outcome,
        evidence_hash: chain.evidenceHash,
        resolve_tx_id: input.resolveTxId,
        evidence: input.evidence ?? null,
        verification: 'chain_state_and_mirror_transaction_verified',
      },
    });
    await notarizeMarketEvent(eventId).catch((err) =>
      logger.warn({ err, eventId }, 'resolution event notarization failed'),
    );
  }
  return { outcome, evidenceHash: chain.evidenceHash, eventId };
}

export async function markResolved(input: {
  challengeId: string;
  outcome: 'yes' | 'no' | 'invalid';
  evidenceHash?: string | null;
  resolveTxId?: string | null;
}): Promise<void> {
  await query(
    `UPDATE market_challenges SET status = 'resolved', outcome = $2, evidence_hash = $3, resolve_tx_id = $4, updated_at = now() WHERE id = $1`,
    [input.challengeId, input.outcome, input.evidenceHash ?? null, input.resolveTxId ?? null],
  );
  // Best-effort [exchange] broadcast — resolution is the verdict moment.
  void (async () => {
    try {
      const challenge = await getChallenge(input.challengeId).catch(() => null);
      const n = await import('./notify.js');
      await n.broadcastChallengeResolved({
        challengeId: input.challengeId,
        statement: challenge?.statement ?? null,
        outcome: input.outcome,
        evidenceHash: input.evidenceHash,
        resolveTxId: input.resolveTxId,
      });
    } catch {
      // Never fail resolution on a broadcast error.
    }
  })();
}

export async function markPositionClaimed(input: {
  positionId: string;
  payoutAmountTinybar?: string | null;
  payoutTxId?: string | null;
  status?: 'claimed' | 'refunded' | 'failed';
}): Promise<void> {
  await query(
    `UPDATE market_challenge_positions
        SET status = $2, payout_amount_tinybar = COALESCE($3, payout_amount_tinybar),
            payout_tx_id = COALESCE($4, payout_tx_id), updated_at = now()
      WHERE id = $1`,
    [
      input.positionId,
      input.status ?? 'claimed',
      input.payoutAmountTinybar ?? null,
      input.payoutTxId ?? null,
    ],
  );
}
