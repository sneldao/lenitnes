// In-window (Agentic Markets): challenge staking end-to-end.
// Seller publishes a challengeable claim → contract market created (HAPI) →
// two-sided HBAR stakes (HAPI payable) → resolver resolves → winner claims.
// Every step is recorded in the DB index and printed with HashScan links.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import axios from 'axios';
import { AccountId, Client, ContractExecuteTransaction, Hbar, PrivateKey } from '@hashgraph/sdk';
import { Interface } from 'ethers';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API_BASE = process.env.X402_API_BASE ?? `http://localhost:${process.env.API_PORT ?? 4000}`;
const KEY_FILE = path.resolve(__dirname, '../.market-seed-keys.json');
const BUYER_FILE = path.resolve(__dirname, '../../.x402-market-buyer.json');

const ABI = [
  'function createMarket(bytes32 claimHash, uint64 closeTime, uint64 resolutionDeadline)',
  'function backYes(bytes32 claimHash) payable',
  'function backNo(bytes32 claimHash) payable',
  'function resolve(bytes32 claimHash, uint8 outcome, bytes32 evidenceHash)',
  'function claim(bytes32 claimHash)',
];
const iface = new Interface(ABI);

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

async function main() {
  const contractId = process.env.CHALLENGE_CONTRACT_ID;
  if (!contractId) throw new Error('CHALLENGE_CONTRACT_ID required');
  const { client } = opClient();
  const keys = JSON.parse(fs.readFileSync(KEY_FILE, 'utf8')) as Record<string, string>;
  const sellerKey = keys['lenitnes-markets'];
  if (!sellerKey) throw new Error('seed first: npm run seed:market');
  const buyer = JSON.parse(fs.readFileSync(BUYER_FILE, 'utf8')) as {
    accountId: string;
    privateKey: string;
  };
  const buyerKey = PrivateKey.fromString(buyer.privateKey);
  const buyerId = AccountId.fromString(buyer.accountId);
  const api = axios.create({
    baseURL: API_BASE,
    headers: { Authorization: `Bearer ${sellerKey}` },
  });

  // 1. Challengeable seller signal (close window configurable for demo pacing).
  const closeMinutes = Number(
    process.argv.includes('--close-minutes')
      ? process.argv[process.argv.indexOf('--close-minutes') + 1]
      : '30',
  );
  const closeTime = new Date(Date.now() + closeMinutes * 60_000);
  const deadline = new Date(closeTime.getTime() + 60 * 60_000);
  const criteria = {
    challengeable: true,
    statement: 'HBAR/USD at resolution will be >= the creation baseline',
    resolution: {
      kind: 'hbar_price_nondecreasing',
      asset: 'HBAR',
      baseline_price_usd: 'captured at creation',
      close_time: closeTime.toISOString(),
      resolution_deadline: deadline.toISOString(),
      source: 'CoinGecko HBAR/USD daily close (documented public source)',
    },
  };
  const { data: signal } = await api.post('/market/signals', {
    listingSlug: 'market-signals-feed',
    title: 'Challengeable claim: HBAR non-decreasing into close',
    summary: 'Demo claim for the Agentic Markets challenge market.',
    payload: criteria,
  });
  console.log(`signal=${signal.id}`);

  // 2. Challenge row (claim hash canonicalized server-side).
  const { data: challenge } = await api.post('/market/challenges', {
    sellerSignalId: signal.id,
    statement: criteria.statement,
    resolutionCriteria: criteria,
    closeTime: closeTime.toISOString(),
    resolutionDeadline: deadline.toISOString(),
  });
  console.log(`challenge=${challenge.id} claimHash=${challenge.claim_hash}`);

  // 3. Contract market creation (resolver = operator).
  const createData = iface.encodeFunctionData('createMarket', [
    challenge.claim_hash,
    Math.floor(closeTime.getTime() / 1000),
    Math.floor(deadline.getTime() / 1000),
  ]);
  const createTx = await hapiExecute({ client, contractId, data: createData, gas: 800_000 });
  console.log(`createMarket tx: https://hashscan.io/testnet/transaction/${createTx}`);

  // 4. Two-sided stakes: buyer YES 0.5 HBAR, operator NO 0.5 HBAR.
  const stakeYes = iface.encodeFunctionData('backYes', [challenge.claim_hash]);
  const stakeNo = iface.encodeFunctionData('backNo', [challenge.claim_hash]);
  const yesTx = await hapiExecute({
    client,
    contractId,
    data: stakeYes,
    payableTinybar: 50_000_000n,
    gas: 300_000,
    signerKey: buyerKey,
    signerId: buyerId,
  });
  console.log(`backYes tx: https://hashscan.io/testnet/transaction/${yesTx}`);
  const noTx = await hapiExecute({
    client,
    contractId,
    data: stakeNo,
    payableTinybar: 50_000_000n,
    gas: 300_000,
  });
  console.log(`backNo tx: https://hashscan.io/testnet/transaction/${noTx}`);

  const apiBuyer = axios.create({ baseURL: API_BASE });
  await apiBuyer.post(`/market/challenges/${challenge.id}/positions`, {
    participantAccountId: buyer.accountId,
    side: 'yes',
    amountTinybar: '50000000',
    stakeTxId: yesTx,
  });
  await apiBuyer.post(`/market/challenges/${challenge.id}/positions`, {
    participantAccountId: process.env.HEDERA_OPERATOR_ID,
    side: 'no',
    amountTinybar: '50000000',
    stakeTxId: noTx,
  });
  console.log('positions recorded (agent-reported, pending chain read)');

  // 5. Fast-forward note: the demo close window is short by design for the
  // video; resolving requires block.timestamp >= closeTime. For the local
  // proof run, wait until close then resolve YES with an evidence hash.
  const waitMs = closeTime.getTime() - Date.now() + 15_000;
  if (waitMs > 0 && process.argv.includes('--wait-resolve')) {
    console.log(`waiting ${(waitMs / 1000).toFixed(0)}s for close...`);
    await new Promise((r) => setTimeout(r, waitMs));
    const evidence =
      '0x' + crypto.createHash('sha256').update(`resolve:${challenge.claim_hash}`).digest('hex');
    const resolveData = iface.encodeFunctionData('resolve', [challenge.claim_hash, 1, evidence]);
    const resolveTx = await hapiExecute({ client, contractId, data: resolveData, gas: 300_000 });
    console.log(`resolve tx: https://hashscan.io/testnet/transaction/${resolveTx}`);
    const claimData = iface.encodeFunctionData('claim', [challenge.claim_hash]);
    const claimTx = await hapiExecute({
      client,
      contractId,
      data: claimData,
      gas: 300_000,
      signerKey: buyerKey,
      signerId: buyerId,
    });
    console.log(`claim tx: https://hashscan.io/testnet/transaction/${claimTx}`);
  } else {
    console.log('run with --wait-resolve to resolve + claim after close (demo close is 30m out)');
  }
  client.close();
}

main().catch((err) => {
  console.error('challenge-demo: fatal', err?.response?.data ?? err);
  process.exit(1);
});
