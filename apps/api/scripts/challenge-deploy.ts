// In-window (Agentic Markets): deploy SignalChallengeMarket via direct HAPI.
// Writes contract id/address to stdout for CHALLENGE_CONTRACT_* env config.
import fs from 'node:fs';
import path from 'node:path';
import { AccountId, Client, ContractCreateFlow, Hbar, PrivateKey } from '@hashgraph/sdk';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config();

const operatorId = AccountId.fromString(process.env.HEDERA_OPERATOR_ID ?? '');
const keyType = process.env.HEDERA_OPERATOR_KEY_TYPE ?? 'ecdsa';
const rawKey = process.env.HEDERA_OPERATOR_KEY ?? '';
if (!operatorId || !rawKey) throw new Error('HEDERA_OPERATOR_ID/KEY required');

function parseKey(raw: string): PrivateKey {
  if (keyType === 'ed25519') return PrivateKey.fromStringED25519(raw);
  try {
    return PrivateKey.fromStringECDSA(raw);
  } catch {
    return PrivateKey.fromString(raw);
  }
}

const buildPath = path.resolve(process.cwd(), 'contracts/build/SignalChallengeMarket.json');
if (!fs.existsSync(buildPath)) throw new Error('run challenge-compile first');
const { bytecode } = JSON.parse(fs.readFileSync(buildPath, 'utf8')) as { bytecode: string };

const client = Client.forTestnet().setOperator(operatorId, parseKey(rawKey));
client.setDefaultMaxTransactionFee(new Hbar(20));

const flow = new ContractCreateFlow()
  .setBytecode(bytecode)
  .setGas(2_000_000)
  .setAdminKey(parseKey(rawKey).publicKey);

const create = await flow.execute(client);
const createReceipt = await create.getReceipt(client);
console.log(`contractId=${createReceipt.contractId?.toString() ?? 'NONE'}`);
console.log(`txId=${create.transactionId.toString()}`);
console.log(`solidityAddress=${createReceipt.contractId?.toSolidityAddress() ?? 'NONE'}`);
console.log(
  `hashscan=https://hashscan.io/testnet/contract/${createReceipt.contractId?.toString() ?? ''}`,
);
