// In-window (Agentic Markets): challenge staking end-to-end with evidence-grade resolution.
// Seller publishes a numerically pre-registered claim → contract market created →
// an LLM buyer decides YES/NO under deterministic stake policy → two-sided HBAR
// stakes → resolution evidence is captured and hashed → contract resolves to the
// computed outcome → winner claims → chain/mirror-verified index events are written.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import axios from 'axios';
import { AccountId, Client, ContractExecuteTransaction, Hbar, PrivateKey } from '@hashgraph/sdk';
import { Interface } from 'ethers';
import { completeMarketJson, sha256Hex } from './market-llm.js';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API_BASE = process.argv.includes('--api')
  ? process.argv[process.argv.indexOf('--api') + 1]
  : (process.env.X402_API_BASE ?? `http://localhost:${process.env.API_PORT ?? 4000}`);
const KEY_FILE = path.resolve(__dirname, '../.market-seed-keys.json');
const BUYER_FILE = path.resolve(__dirname, '../../.x402-market-buyer.json');
const SELLERS_FILE = path.resolve(__dirname, '../../.x402-market-sellers.json');
const EVIDENCE_OUT = process.argv.includes('--evidence-out')
  ? path.resolve(process.argv[process.argv.indexOf('--evidence-out') + 1])
  : null;

const ABI = [
  'function createMarket(bytes32 claimHash, uint64 closeTime, uint64 resolutionDeadline)',
  'function backYes(bytes32 claimHash) payable',
  'function backNo(bytes32 claimHash) payable',
  'function resolve(bytes32 claimHash, uint8 outcome, bytes32 evidenceHash)',
  'function claim(bytes32 claimHash)',
];
const iface = new Interface(ABI);

function canonicalize(value: unknown): unknown {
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

function canonicalStringify(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

function opClient(): { client: Client; key: PrivateKey; id: AccountId } {
  const rawKey = process.env.HEDERA_OPERATOR_KEY ?? '';
  const keyType = process.env.HEDERA_OPERATOR_KEY_TYPE ?? 'ecdsa';
  const key =
    keyType === 'ed25519'
      ? PrivateKey.fromStringED25519(rawKey)
      : PrivateKey.fromStringECDSA(rawKey);
  const id = AccountId.fromString(process.env.HEDERA_OPERATOR_ID ?? '');
  const client = Client.forTestnet().setOperator(id, key);
  client.setDefaultMaxTransactionFee(new Hbar(10));
  return { client, key, id };
}

async function hapiExecute(input: {
  client: Client;
  contractId: string;
  data: string;
  payableTinybar?: bigint;
  gas?: number;
  signerKey?: PrivateKey;
  signerId?: AccountId;
}): Promise<string> {
  const tx = new ContractExecuteTransaction()
    .setContractId(input.contractId)
    .setGas(input.gas ?? 500_000)
    .setFunctionParameters(Buffer.from(input.data.slice(2), 'hex'))
    .setMaxTransactionFee(new Hbar(10));
  if (input.payableTinybar) tx.setPayableAmount(Hbar.fromTinybars(Number(input.payableTinybar)));
  let exec;
  if (input.signerKey && input.signerId) {
    const c = Client.forTestnet().setOperator(input.signerId, input.signerKey);
    c.setDefaultMaxTransactionFee(new Hbar(10));
    await tx.freezeWith(c);
    await tx.sign(input.signerKey);
    exec = await tx.execute(c);
    c.close();
  } else {
    exec = await tx.execute(input.client);
  }
  const receipt = await exec.getReceipt(input.client);
  if (receipt.status.toString() !== 'SUCCESS')
    throw new Error(`contract exec failed: ${receipt.status}`);
  return exec.transactionId.toString();
}

interface SourceObservation {
  source: string;
  url: string;
  http_status: number;
  fetched_at: string;
  response_sha256: string;
  price_usd: number;
  source_updated_at: string | null;
  raw_body: string;
}

async function fetchHbarUsd(): Promise<SourceObservation> {
  const url =
    'https://api.coingecko.com/api/v3/simple/price?ids=hedera-hashgraph&vs_currencies=usd&include_last_updated_at=true';
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  const body = await res.text();
  if (!res.ok) throw new Error(`coingecko_http_${res.status}`);
  const parsed = JSON.parse(body) as {
    'hedera-hashgraph'?: { usd?: number; last_updated_at?: number };
  };
  const price = parsed['hedera-hashgraph']?.usd;
  if (typeof price !== 'number' || !(price > 0)) throw new Error('coingecko_bad_price');
  const updated = parsed['hedera-hashgraph']?.last_updated_at;
  return {
    source: 'CoinGecko simple price API',
    url,
    http_status: res.status,
    fetched_at: new Date().toISOString(),
    response_sha256: sha256Hex(body),
    price_usd: price,
    source_updated_at: updated ? new Date(updated * 1000).toISOString() : null,
    raw_body: body,
  };
}

async function fetchBinanceCorroboration(): Promise<Record<string, unknown> | null> {
  const url = 'https://api.binance.com/api/v3/ticker/price?symbol=HBARUSDT';
  try {
    const res = await fetch(url, { headers: { accept: 'application/json' } });
    const body = await res.text();
    if (!res.ok) return null;
    const parsed = JSON.parse(body) as { price?: string };
    return {
      source: 'Binance HBARUSDT spot ticker (corroboration only)',
      url,
      http_status: res.status,
      fetched_at: new Date().toISOString(),
      response_sha256: sha256Hex(body),
      price_usdt: parsed.price ? Number(parsed.price) : null,
      raw_body: body,
    };
  } catch {
    return null;
  }
}

async function postWithRetry(
  api: ReturnType<typeof axios.create>,
  pathName: string,
  body: Record<string, unknown>,
  attempts = 3,
) {
  let lastError: unknown = null;
  for (let i = 0; i < attempts; i++) {
    try {
      return await api.post(pathName, body);
    } catch (err) {
      lastError = err;
      if (i < attempts - 1) await new Promise((resolve) => setTimeout(resolve, 3_000));
    }
  }
  throw lastError;
}

async function main() {
  const contractId = process.env.CHALLENGE_CONTRACT_ID;
  if (!contractId) throw new Error('CHALLENGE_CONTRACT_ID required');
  const operatorAccountId = process.env.HEDERA_OPERATOR_ID ?? '';
  const { client } = opClient();
  const keys = JSON.parse(fs.readFileSync(KEY_FILE, 'utf8')) as Record<string, string>;
  const sellerKeyName = process.env.CHALLENGE_SELLER_KEY_NAME ?? 'lenitnes-markets';
  const sellerKey = keys[sellerKeyName];
  if (!sellerKey) throw new Error(`seller API key missing for ${sellerKeyName}`);
  const listingSlug = process.env.CHALLENGE_LISTING_SLUG ?? 'market-signals-feed';
  const buyer = JSON.parse(fs.readFileSync(BUYER_FILE, 'utf8')) as {
    accountId: string;
    privateKey: string;
  };
  const sellerWallets = JSON.parse(fs.readFileSync(SELLERS_FILE, 'utf8')) as Record<
    string,
    { accountId: string; privateKey: string }
  >;
  const sellerWallet = sellerWallets['lenitnes-markets'];
  if (!sellerWallet) throw new Error('lenitnes-markets seller wallet missing');
  const sellerKeyWallet = PrivateKey.fromString(sellerWallet.privateKey);
  const sellerAccountId = AccountId.fromString(sellerWallet.accountId);
  const buyerKey = PrivateKey.fromString(buyer.privateKey);
  const buyerId = AccountId.fromString(buyer.accountId);
  const api = axios.create({
    baseURL: API_BASE,
    headers: { Authorization: `Bearer ${sellerKey}` },
  });
  const apiPublic = axios.create({ baseURL: API_BASE });

  // 1. Capture the numeric baseline before the claim exists. This is the
  // pre-registration step: no placeholder strings, no post hoc baseline.
  const baseline = await fetchHbarUsd();
  const closeMinutes = Number(
    process.argv.includes('--close-minutes')
      ? process.argv[process.argv.indexOf('--close-minutes') + 1]
      : '12',
  );
  const closeTime = new Date(Date.now() + closeMinutes * 60_000);
  const deadline = new Date(closeTime.getTime() + 60 * 60_000);
  const criteria = {
    challengeable: true,
    statement: `HBAR/USD at ${closeTime.toISOString()} will be >= creation baseline ${baseline.price_usd}`,
    resolution: {
      kind: 'hbar_price_nondecreasing',
      asset: 'HBAR',
      comparator: 'resolution_price_usd >= baseline_price_usd',
      baseline_price_usd: baseline.price_usd,
      baseline_observed_at: baseline.fetched_at,
      baseline_source_updated_at: baseline.source_updated_at,
      close_time: closeTime.toISOString(),
      resolution_deadline: deadline.toISOString(),
      source: baseline.source,
      source_url: baseline.url,
      resolution_rule:
        'Fetch the same CoinGecko simple-price endpoint once after close_time; YES when usd >= baseline_price_usd, otherwise NO.',
    },
  };
  const { data: signal } = await api.post('/market/signals', {
    listingSlug,
    title: 'Challengeable claim: HBAR non-decreasing into close',
    summary: 'Numerically pre-registered claim for the Agentic Markets challenge market.',
    payload: criteria,
  });
  console.log(`signal=${signal.id}`);

  const { data: challenge } = await api.post('/market/challenges', {
    sellerSignalId: signal.id,
    statement: criteria.statement,
    resolutionCriteria: criteria,
    closeTime: closeTime.toISOString(),
    resolutionDeadline: deadline.toISOString(),
  });
  console.log(`challenge=${challenge.id} claimHash=${challenge.claim_hash}`);

  // 2. Create the contract market and attach the mirror-verified create tx.
  const createData = iface.encodeFunctionData('createMarket', [
    challenge.claim_hash,
    Math.floor(closeTime.getTime() / 1000),
    Math.floor(deadline.getTime() / 1000),
  ]);
  const createTx = await hapiExecute({ client, contractId, data: createData, gas: 800_000 });
  console.log(`createMarket tx: https://hashscan.io/testnet/transaction/${createTx}`);
  const createIndex = await postWithRetry(
    apiPublic,
    `/market/challenges/${challenge.id}/index-chain`,
    {
      createTxId: createTx,
      creatorAccountId: operatorAccountId,
    },
  );
  console.log(`create indexed chainExists=${createIndex.data.chainExists}`);

  // 3. Model decision: the buyer chooses YES/NO and a desired size. Deterministic
  // policy clamps size and never lets the model alter contract/payee/window terms.
  const decisionInput = {
    claim: criteria,
    claim_hash: challenge.claim_hash,
    buyer_account_id: buyer.accountId,
    seconds_to_close: Math.max(0, Math.floor((closeTime.getTime() - Date.now()) / 1000)),
    hard_policy: {
      side_must_be_yes_or_no: true,
      min_stake_hbar: 0.1,
      max_stake_hbar: 0.5,
      contract_id: contractId,
      model_cannot_change_close_time_resolver_or_claim_hash: true,
    },
  };
  const llm = await completeMarketJson({
    task: 'You are an autonomous buyer agent deciding whether to back YES or NO in a binary underwriting market on this pre-registered HBAR price claim. This is a short-horizon testnet market. Be decisive: choose exactly one side, estimate confidence, and propose a stake size. Do not ask for more data.',
    input: decisionInput,
    schema:
      '{"side":"yes|no","confidence":0.0,"stake_hbar":0.1,"rationale":"short explanation","main_risk":"short risk"}',
    maxTokens: 350,
  });
  const modelSide = typeof llm.output?.side === 'string' ? llm.output.side.toLowerCase() : null;
  const buyerSide: 'yes' | 'no' = modelSide === 'no' ? 'no' : 'yes';
  const modelAccepted = llm.ok && (modelSide === 'yes' || modelSide === 'no');
  const requestedStake = Number(llm.output?.stake_hbar ?? 0.5);
  const clampedStake = Math.min(
    0.5,
    Math.max(0.1, Number.isFinite(requestedStake) ? requestedStake : 0.5),
  );
  const stakeTinybar = BigInt(Math.round(clampedStake * 100_000_000));
  const decisionEvidence = {
    accepted: modelAccepted,
    fallback_side_used: modelAccepted ? null : 'yes',
    provider: llm.provider,
    model: llm.model,
    input_hash: llm.input_hash,
    output_hash: llm.output_hash,
    output: llm.output,
    cost_usd: llm.cost_usd,
    error: llm.error,
    executed_policy: {
      requested_stake_hbar: Number.isFinite(requestedStake) ? requestedStake : null,
      executed_stake_hbar: clampedStake,
      min_stake_hbar: 0.1,
      max_stake_hbar: 0.5,
    },
  };
  console.log(
    `buyer model side=${buyerSide} accepted=${modelAccepted} stake=${clampedStake} HBAR provider=${llm.provider}`,
  );

  // 4. Capital at risk: the seller always underwrites its own claim with YES.
  // The buyer model may agree (YES) or adversarially challenge (NO). If the
  // buyer agrees, the operator market-makes NO so the market is still two-sided.
  const sellerStakeData = iface.encodeFunctionData('backYes', [challenge.claim_hash]);
  const sellerStakeTx = await hapiExecute({
    client,
    contractId,
    data: sellerStakeData,
    payableTinybar: stakeTinybar,
    gas: 300_000,
    signerKey: sellerKeyWallet,
    signerId: sellerAccountId,
  });
  console.log(
    `seller underwriting YES tx: https://hashscan.io/testnet/transaction/${sellerStakeTx}`,
  );

  const buyerStakeData = iface.encodeFunctionData(buyerSide === 'yes' ? 'backYes' : 'backNo', [
    challenge.claim_hash,
  ]);
  const buyerStakeTx = await hapiExecute({
    client,
    contractId,
    data: buyerStakeData,
    payableTinybar: stakeTinybar,
    gas: 300_000,
    signerKey: buyerKey,
    signerId: buyerId,
  });
  console.log(`buyer ${buyerSide} tx: https://hashscan.io/testnet/transaction/${buyerStakeTx}`);

  let operatorSide: 'yes' | 'no' | null = null;
  let operatorStakeTx: string | null = null;
  if (buyerSide === 'yes') {
    operatorSide = 'no';
    const operatorStakeData = iface.encodeFunctionData('backNo', [challenge.claim_hash]);
    operatorStakeTx = await hapiExecute({
      client,
      contractId,
      data: operatorStakeData,
      payableTinybar: stakeTinybar,
      gas: 300_000,
    });
    console.log(`operator NO tx: https://hashscan.io/testnet/transaction/${operatorStakeTx}`);
  } else {
    console.log('buyer challenged seller directly — no operator hedge needed');
  }

  const sellerPosition = await postWithRetry(
    apiPublic,
    `/market/challenges/${challenge.id}/positions`,
    {
      participantAccountId: sellerWallet.accountId,
      side: 'yes',
      amountTinybar: stakeTinybar.toString(),
      stakeTxId: sellerStakeTx,
      decision: {
        role: 'seller_underwriting',
        policy: 'seller_always_stakes_yes_behind_own_claim',
        executed_stake_hbar: clampedStake,
      },
    },
  );
  const buyerPosition = await postWithRetry(
    apiPublic,
    `/market/challenges/${challenge.id}/positions`,
    {
      participantAccountId: buyer.accountId,
      side: buyerSide,
      amountTinybar: stakeTinybar.toString(),
      stakeTxId: buyerStakeTx,
      decision: decisionEvidence,
    },
  );
  let operatorPosition: { data?: { id?: string } } | null = null;
  if (operatorSide && operatorStakeTx) {
    operatorPosition = await postWithRetry(
      apiPublic,
      `/market/challenges/${challenge.id}/positions`,
      {
        participantAccountId: operatorAccountId,
        side: operatorSide,
        amountTinybar: stakeTinybar.toString(),
        stakeTxId: operatorStakeTx,
      },
    );
  }
  console.log('positions mirror-verified and recorded');

  const positions = [
    {
      id: sellerPosition.data.id as string,
      participant: sellerWallet.accountId,
      side: 'yes' as const,
      signer: 'seller' as const,
      stakeTx: sellerStakeTx,
    },
    {
      id: buyerPosition.data.id as string,
      participant: buyer.accountId,
      side: buyerSide,
      signer: 'buyer' as const,
      stakeTx: buyerStakeTx,
    },
    ...(operatorPosition?.data?.id && operatorSide && operatorStakeTx
      ? [
          {
            id: operatorPosition.data.id as string,
            participant: operatorAccountId,
            side: operatorSide,
            signer: 'operator' as const,
            stakeTx: operatorStakeTx,
          },
        ]
      : []),
  ];
  const artifactBase = {
    artifact_version: 1,
    created_at: new Date().toISOString(),
    challenge_id: challenge.id,
    claim_hash: challenge.claim_hash,
    contract_id: contractId,
    decision: decisionEvidence,
    transactions: {
      create_market: createTx,
      seller_underwriting_stake: sellerStakeTx,
      buyer_stake: buyerStakeTx,
      operator_stake: operatorStakeTx,
      resolve: null as string | null,
      winner_claims: [] as string[],
    },
  };

  // 5. Resolve from actual source evidence when requested. The outcome is
  // computed from the numeric comparison; it is not hardcoded.
  if (process.argv.includes('--wait-resolve')) {
    const waitMs = closeTime.getTime() - Date.now() + 12_000;
    if (waitMs > 0) {
      console.log(`waiting ${(waitMs / 1000).toFixed(0)}s for close...`);
      await new Promise((r) => setTimeout(r, waitMs));
    }
    const resolution = await fetchHbarUsd();
    const corroboration = await fetchBinanceCorroboration();
    const outcome: 'yes' | 'no' = resolution.price_usd >= baseline.price_usd ? 'yes' : 'no';
    const hashedEvidence = {
      evidence_version: 1,
      claim_hash: challenge.claim_hash,
      statement: criteria.statement,
      resolution_rule: criteria.resolution.resolution_rule,
      comparator: criteria.resolution.comparator,
      baseline,
      resolution,
      corroboration,
      computed_outcome: outcome,
      computed_at: new Date().toISOString(),
      trusted_resolver_model: 'operator_demo_resolver_not_decentralized',
    };
    const evidenceHash = sha256Hex(canonicalStringify(hashedEvidence));
    const outcomeEnum = outcome === 'yes' ? 1 : 2;
    const resolveData = iface.encodeFunctionData('resolve', [
      challenge.claim_hash,
      outcomeEnum,
      evidenceHash,
    ]);
    const resolveTx = await hapiExecute({ client, contractId, data: resolveData, gas: 300_000 });
    console.log(`resolve ${outcome} tx: https://hashscan.io/testnet/transaction/${resolveTx}`);

    const compactEvidence = {
      evidence_version: 1,
      evidence_hash: evidenceHash,
      baseline_price_usd: baseline.price_usd,
      baseline_observed_at: baseline.fetched_at,
      resolution_price_usd: resolution.price_usd,
      resolution_observed_at: resolution.fetched_at,
      baseline_response_sha256: baseline.response_sha256,
      resolution_response_sha256: resolution.response_sha256,
      computed_outcome: outcome,
      canonicalization:
        'sha256 over recursively key-sorted JSON; full artifact committed in docs/evidence',
    };
    const resolutionIndex = await postWithRetry(
      apiPublic,
      `/market/challenges/${challenge.id}/resolution`,
      {
        resolveTxId: resolveTx,
        resolverAccountId: operatorAccountId,
        evidence: compactEvidence,
      },
    );
    console.log(`resolution indexed outcome=${resolutionIndex.data.outcome}`);

    const winningPositions = positions.filter((position) => position.side === outcome);
    const claimData = iface.encodeFunctionData('claim', [challenge.claim_hash]);
    const winnerClaims: Array<{
      participant: string;
      position_id: string;
      tx: string;
      payout_tinybar: unknown;
    }> = [];
    for (const position of winningPositions) {
      const claimTx =
        position.signer === 'buyer'
          ? await hapiExecute({
              client,
              contractId,
              data: claimData,
              gas: 300_000,
              signerKey: buyerKey,
              signerId: buyerId,
            })
          : position.signer === 'seller'
            ? await hapiExecute({
                client,
                contractId,
                data: claimData,
                gas: 300_000,
                signerKey: sellerKeyWallet,
                signerId: sellerAccountId,
              })
            : await hapiExecute({ client, contractId, data: claimData, gas: 300_000 });
      console.log(
        `${position.signer} winner claim tx: https://hashscan.io/testnet/transaction/${claimTx}`,
      );
      const claimIndex = await postWithRetry(
        apiPublic,
        `/market/challenges/${challenge.id}/positions/${position.id}/claim`,
        { payoutTxId: claimTx },
      );
      console.log(
        `claim indexed participant=${position.participant} payout=${claimIndex.data.payout_amount_tinybar} tinybar`,
      );
      winnerClaims.push({
        participant: position.participant,
        position_id: position.id,
        tx: claimTx,
        payout_tinybar: claimIndex.data.payout_amount_tinybar,
      });
    }
    const artifact = {
      ...artifactBase,
      transactions: {
        ...artifactBase.transactions,
        resolve: resolveTx,
        winner_claims: winnerClaims.map((claim) => claim.tx),
      },
      hashed_evidence: hashedEvidence,
      evidence_hash: evidenceHash,
      evidence_canonicalization: 'sha256 over recursively key-sorted JSON',
      compact_index_evidence: compactEvidence,
      winner_claims_detail: winnerClaims,
    };
    const outPath =
      EVIDENCE_OUT ??
      path.resolve(process.cwd(), `../../docs/evidence/challenge-resolution-${Date.now()}.json`);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(artifact, null, 2) + '\n');
    console.log(`evidence artifact → ${outPath}`);
  } else {
    const outPath =
      EVIDENCE_OUT ??
      path.resolve(process.cwd(), `../../docs/evidence/challenge-open-${Date.now()}.json`);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(artifactBase, null, 2) + '\n');
    console.log('run with --wait-resolve to resolve + claim after close');
    console.log(`open-market artifact → ${outPath}`);
  }
  client.close();
}

main().catch((err) => {
  console.error('challenge-demo: fatal', err?.response?.data ?? err);
  process.exit(1);
});
