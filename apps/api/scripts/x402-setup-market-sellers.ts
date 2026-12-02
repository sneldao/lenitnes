// Provisions distinct Hedera testnet payee accounts for the two seeded
// marketplace sellers. Unlike a one-merchant storefront, settlement can
// then flow to seller-specific accounts. Keys stay local and gitignored;
// stdout intentionally prints account ids but never private keys.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { Client, PrivateKey, AccountCreateTransaction, Hbar, AccountId } from '@hashgraph/sdk';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_FILE = path.resolve(__dirname, '../../.x402-market-sellers.json');
const FUND_HBAR = Number(process.env.MARKET_SELLER_FUND_HBAR ?? 1);
const SELLERS = [
  ['lenitnes-markets', 'LENITNES market seller — markets vertical'],
  ['lenitnes-research', 'LENITNES market seller — research vertical'],
] as const;

interface SellerAccount {
  accountId: string;
  evmAddress: string;
  privateKey: string;
  fundedHbar: number;
  createdAt: string;
  network: string;
}

function parseOperatorKey(raw: string): PrivateKey {
  const type = (process.env.HEDERA_OPERATOR_KEY_TYPE ?? 'ecdsa').toLowerCase();
  if (type === 'ed25519') return PrivateKey.fromStringED25519(raw);
  if (type === 'ecdsa') return PrivateKey.fromStringECDSA(raw);
  return PrivateKey.fromString(raw);
}

async function main() {
  const operatorId = process.env.HEDERA_OPERATOR_ID;
  const operatorKeyRaw = process.env.HEDERA_OPERATOR_KEY;
  const network = process.env.HEDERA_NETWORK ?? 'testnet';
  if (!operatorId || !operatorKeyRaw) {
    console.error('FAIL: HEDERA_OPERATOR_ID / HEDERA_OPERATOR_KEY not set in .env');
    process.exit(1);
  }

  const accounts: Record<string, SellerAccount> = fs.existsSync(OUT_FILE)
    ? JSON.parse(fs.readFileSync(OUT_FILE, 'utf8'))
    : {};
  const missing = SELLERS.filter(([slug]) => !accounts[slug]);
  if (missing.length === 0) {
    console.log('market seller accounts already provisioned:');
    for (const [slug] of SELLERS) console.log(`  ${slug} = ${accounts[slug].accountId}`);
    process.exit(0);
  }

  const client = network === 'mainnet' ? Client.forMainnet() : Client.forTestnet();
  client.setOperator(AccountId.fromString(operatorId), parseOperatorKey(operatorKeyRaw));

  for (const [slug, memo] of missing) {
    const key = PrivateKey.generateECDSA();
    const createTx = await new AccountCreateTransaction()
      .setKey(key.publicKey)
      .setInitialBalance(Hbar.from(FUND_HBAR))
      .setAccountMemo(memo)
      .execute(client);
    const receipt = await createTx.getReceipt(client);
    if (!receipt.accountId) throw new Error(`account creation returned no accountId for ${slug}`);
    accounts[slug] = {
      accountId: receipt.accountId.toString(),
      evmAddress: key.publicKey.toEvmAddress(),
      privateKey: key.toString(),
      fundedHbar: FUND_HBAR,
      createdAt: new Date().toISOString(),
      network,
    };
    console.log(`created ${slug} = ${receipt.accountId.toString()}`);
    console.log(`  https://hashscan.io/${network}/account/${receipt.accountId.toString()}`);
  }

  fs.writeFileSync(OUT_FILE, JSON.stringify(accounts, null, 2) + '\n', { mode: 0o600 });
  console.log(`saved credentials (gitignored, mode 600) → ${OUT_FILE}`);
  client.close();
  process.exit(0);
}

main().catch((err) => {
  console.error('x402-setup-market-sellers: fatal', err);
  process.exit(1);
});
