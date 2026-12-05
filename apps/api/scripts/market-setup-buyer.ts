// In-window (Agentic Markets): provision the autonomous buyer wallet.
// ECDSA key WITH alias (JSON-RPC compatible), max_automatic_token_associations=0
// so the buyer must explicitly associate HTS collections (agent-controlled step).
// Credentials go to apps/.x402-market-buyer.json (gitignored, mode 0600).
import fs from 'node:fs';
import path from 'node:path';
import { AccountCreateTransaction, AccountId, Client, Hbar, PrivateKey } from '@hashgraph/sdk';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config();

const OUTFILE = path.resolve(process.cwd(), '../.x402-market-buyer.json');

async function main() {
  const operatorId = AccountId.fromString(process.env.HEDERA_OPERATOR_ID ?? '');
  const rawKey = process.env.HEDERA_OPERATOR_KEY ?? '';
  const keyType = process.env.HEDERA_OPERATOR_KEY_TYPE ?? 'ecdsa';
  if (!process.env.HEDERA_OPERATOR_ID || !rawKey) throw new Error('operator credentials required');
  const operatorKey =
    keyType === 'ed25519'
      ? PrivateKey.fromStringED25519(rawKey)
      : PrivateKey.fromStringECDSA(rawKey);

  if (fs.existsSync(OUTFILE)) {
    console.log(`buyer wallet already exists at ${OUTFILE} — refusing to overwrite`);
    return;
  }

  const client = Client.forTestnet().setOperator(operatorId, operatorKey);
  client.setDefaultMaxTransactionFee(new Hbar(10));

  const buyerKey = PrivateKey.generateECDSA();
  const create = await new AccountCreateTransaction()
    .setECDSAKeyWithAlias(buyerKey.publicKey)
    .setInitialBalance(new Hbar(10))
    .setAccountMemo('LENITNES autonomous market buyer')
    .setMaxAutomaticTokenAssociations(0)
    .setMaxTransactionFee(new Hbar(10))
    .execute(client);
  const receipt = await create.getReceipt(client);
  const accountId = receipt.accountId?.toString();
  if (!accountId) throw new Error('account create returned no id');

  const wallet = {
    accountId,
    evmAddress: `0x${buyerKey.publicKey.toEvmAddress()}`,
    privateKey: buyerKey.toString(),
    network: 'testnet',
  };
  fs.writeFileSync(OUTFILE, JSON.stringify(wallet, null, 2), { mode: 0o600 });
  console.log(`buyer=${accountId} evm=${wallet.evmAddress}`);
  console.log(`createTx=${create.transactionId.toString()}`);
  console.log(`saved → ${OUTFILE}`);
  client.close();
}

main().catch((err) => {
  console.error('market-setup-buyer: fatal', err);
  process.exit(1);
});
