// In-window (Agentic Markets): delegate the HTS access pass to a third agent.
// Proves the access credential is composable machine property: buyer holds
// serial S, transfers it to delegate account C, and C (not the buyer) can
// then access the paid feed without paying again.
// Usage: npx tsx scripts/market-delegate-pass.ts --serial 3 --token 0.0.11753033 [--to <accountId>]
import fs from 'node:fs';
import path from 'node:path';
import {
  AccountCreateTransaction,
  AccountId,
  Client,
  Hbar,
  PrivateKey,
  TokenAssociateTransaction,
  TransferTransaction,
} from '@hashgraph/sdk';
import axios from 'axios';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config();

const BUYER_FILE = path.resolve(process.cwd(), '../.x402-market-buyer.json');
const API_BASE = process.env.X402_API_BASE ?? `http://localhost:${process.env.API_PORT ?? 4000}`;
const LISTING = 'market-signals-feed';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const serial = Number(arg('--serial'));
  const tokenId = arg('--token') ?? '';
  if (!serial || !tokenId) throw new Error('usage: --serial N --token 0.0.X [--to 0.0.Y]');
  const operatorId = AccountId.fromString(process.env.HEDERA_OPERATOR_ID ?? '');
  const rawKey = process.env.HEDERA_OPERATOR_KEY ?? '';
  const operatorKey =
    (process.env.HEDERA_OPERATOR_KEY_TYPE ?? 'ecdsa') === 'ed25519'
      ? PrivateKey.fromStringED25519(rawKey)
      : PrivateKey.fromStringECDSA(rawKey);
  const buyer = JSON.parse(fs.readFileSync(BUYER_FILE, 'utf8')) as {
    accountId: string;
    privateKey: string;
  };
  const client = Client.forTestnet().setOperator(operatorId, operatorKey);
  client.setDefaultMaxTransactionFee(new Hbar(10));

  // 1. Third agent: reuse --to or provision a fresh delegate account.
  let delegateId = arg('--to');
  let delegateKey: PrivateKey | undefined;
  if (!delegateId) {
    delegateKey = PrivateKey.generateECDSA();
    const create = await new AccountCreateTransaction()
      .setECDSAKeyWithAlias(delegateKey.publicKey)
      .setInitialBalance(new Hbar(2))
      .setAccountMemo('LENITNES delegate agent (access-pass holder)')
      .setMaxAutomaticTokenAssociations(0)
      .setMaxTransactionFee(new Hbar(10))
      .execute(client);
    const receipt = await create.getReceipt(client);
    delegateId = receipt.accountId?.toString();
    if (!delegateId) throw new Error('delegate account create returned no id');
    console.log(`delegate=${delegateId} createTx=${create.transactionId.toString()}`);
  }

  // 2. Delegate associates the collection (agent-controlled step).
  const associate = new TokenAssociateTransaction()
    .setAccountId(AccountId.fromString(delegateId))
    .setTokenIds([tokenId]);
  await associate.freezeWith(client);
  if (delegateKey) await associate.sign(delegateKey);
  try {
    const assocTx = await associate.execute(client);
    await assocTx.getReceipt(client);
    console.log(`associateTx=${assocTx.transactionId.toString()}`);
  } catch (err) {
    console.log(`associate skipped: ${(err as Error).message.slice(0, 120)}`);
  }

  // 3. Buyer transfers the pass to the delegate.
  const buyerKey = PrivateKey.fromString(buyer.privateKey);
  const xferTx = new TransferTransaction().addNftTransfer(
    tokenId,
    serial,
    buyer.accountId,
    delegateId,
  );
  await xferTx.freezeWith(client);
  await xferTx.sign(buyerKey);
  const xfer = await xferTx.execute(client);
  const xferReceipt = await xfer.getReceipt(client);
  console.log(
    `transferTx=${xfer.transactionId.toString()} status=${xferReceipt.status.toString()}`,
  );

  // 4. Poll mirror until ownership flips, then prove reuse moved with the pass.
  const mirror = 'https://testnet.mirrornode.hedera.com';
  let owner = '';
  for (let i = 0; i < 12; i++) {
    await new Promise((r) => setTimeout(r, 5_000));
    try {
      const { data } = await axios.get(`${mirror}/api/v1/tokens/${tokenId}/nfts/${serial}`);
      owner = data.account_id as string;
      if (owner === delegateId) break;
    } catch {
      /* mirror lag */
    }
  }
  console.log(`mirrorOwner=${owner}`);
  const check = async (accountId: string) => {
    const res = await axios.get(`${API_BASE}/market/listings/${LISTING}/access-feed`, {
      params: { accountId, serial },
      validateStatus: () => true,
    });
    return res.status;
  };
  const delegateStatus = await check(delegateId);
  const buyerStatus = await check(buyer.accountId);
  console.log(`reuse delegate=${delegateStatus} buyer=${buyerStatus}`);
  if (delegateStatus !== 200) throw new Error('delegate reuse failed');
  console.log('DELEGATION PROVEN: pass moved, access follows the holder');
  client.close();
}

main().catch((err) => {
  console.error('market-delegate-pass: fatal', err?.message ?? err);
  process.exit(1);
});
