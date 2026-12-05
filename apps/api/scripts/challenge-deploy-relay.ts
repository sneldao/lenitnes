// In-window fallback: deploy SignalChallengeMarket via the Hashio JSON-RPC
// relay with ethers. Used when direct-HAPI ContractCreateFlow rejects fees.
// Operator account MUST have a key-derived EVM alias (0.0.9137770 does).
import fs from 'node:fs';
import path from 'node:path';
import { JsonRpcProvider, Wallet, ContractFactory } from 'ethers';
import { PrivateKey } from '@hashgraph/sdk';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config();

const rawKey = process.env.HEDERA_OPERATOR_KEY ?? '';
const keyType = process.env.HEDERA_OPERATOR_KEY_TYPE ?? 'ecdsa';
const rpcUrl = process.env.HEDERA_EVM_RPC_URL ?? 'https://testnet.hashio.io/api';
if (!rawKey) throw new Error('HEDERA_OPERATOR_KEY required');

function rawHex(): string {
  const pk =
    keyType === 'ed25519'
      ? PrivateKey.fromStringED25519(rawKey)
      : PrivateKey.fromStringECDSA(rawKey);
  return '0x' + pk.toStringRaw();
}

const buildPath = path.resolve(process.cwd(), 'contracts/build/SignalChallengeMarket.json');
const { abi, bytecode } = JSON.parse(fs.readFileSync(buildPath, 'utf8'));

const provider = new JsonRpcProvider(rpcUrl);
const wallet = new Wallet(rawHex(), provider);
console.log(`deployer=${await wallet.getAddress()}`);

const factory = new ContractFactory(abi, '0x' + bytecode, wallet);
const contract = await factory.deploy();
console.log(`deployTx=${contract.deploymentTransaction()?.hash}`);
await contract.waitForDeployment();
const address = await contract.getAddress();
console.log(`address=${address}`);
// ContractId derivation needs a mirror lookup; print the address and resolve after.
console.log(`hashscan=https://hashscan.io/testnet/contract/${address}`);
