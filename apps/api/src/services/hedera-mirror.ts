// In-window (Agentic Markets): Hedera mirror-node reads for HTS access
// verification. Fail-closed: any unknown/unavailable state rejects.
import { config } from '../config.js';

export interface NftOwnership {
  accountId: string;
  deleted: boolean;
  tokenId: string;
  serialNumber: number;
}

export interface MirrorTransaction {
  transactionId: string;
  result: string;
  name: string;
  entityId: string | null;
  transfers: Array<{ account: string; amount: number; is_approval?: boolean }>;
}

/** Convert Hedera SDK style (0.0.1@sec.nanos) to mirror style (0.0.1-sec-nanos). */
export function mirrorTransactionId(txId: string): string {
  const at = txId.indexOf('@');
  if (at < 0) return txId;
  const account = txId.slice(0, at);
  const stamp = txId.slice(at + 1).replace('.', '-');
  return `${account}-${stamp}`;
}

export function transactionAccountId(txId: string): string | null {
  const at = txId.indexOf('@');
  return at > 0 ? txId.slice(0, at) : null;
}

export async function readHederaTransaction(txId: string): Promise<MirrorTransaction | null> {
  const base = (config.marketAccess.mirrorUrl ?? 'https://testnet.mirrornode.hedera.com').replace(
    /\/$/,
    '',
  );
  const res = await fetch(`${base}/api/v1/transactions/${mirrorTransactionId(txId)}`, {
    headers: { accept: 'application/json' },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`mirror_node_unavailable:${res.status}`);
  const body = (await res.json()) as {
    transactions?: Array<{
      transaction_id?: string;
      result?: string;
      name?: string;
      entity_id?: string | null;
      transfers?: Array<{ account: string; amount: number; is_approval?: boolean }>;
    }>;
  };
  const tx = body.transactions?.[0];
  if (!tx?.transaction_id || !tx.result || !tx.name) return null;
  return {
    transactionId: tx.transaction_id,
    result: tx.result,
    name: tx.name,
    entityId: tx.entity_id ?? null,
    transfers: tx.transfers ?? [],
  };
}

/** Mirror indexing trails consensus by a few seconds; poll briefly rather than
 * treating the first 404 as absence. */
export async function waitForHederaTransaction(
  txId: string,
  attempts = 8,
  delayMs = 2_000,
): Promise<MirrorTransaction | null> {
  for (let i = 0; i < attempts; i++) {
    const tx = await readHederaTransaction(txId);
    if (tx) return tx;
    if (i < attempts - 1) await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  return null;
}

export function contractTransferAmount(tx: MirrorTransaction, contractId: string): number {
  return tx.transfers.filter((t) => t.account === contractId).reduce((sum, t) => sum + t.amount, 0);
}

export function verifySuccessfulContractTransaction(input: {
  tx: MirrorTransaction | null;
  txId: string;
  contractId: string;
  participantAccountId: string;
}): string | null {
  if (!input.tx) return 'transaction_not_indexed';
  if (input.tx.result !== 'SUCCESS') return 'transaction_not_successful';
  if (input.tx.name !== 'CONTRACTCALL') return 'transaction_not_contract_call';
  if (input.tx.entityId !== input.contractId) return 'transaction_contract_mismatch';
  if (transactionAccountId(input.txId) !== input.participantAccountId) {
    return 'transaction_payer_mismatch';
  }
  return null;
}

export async function readNftOwner(
  tokenId: string,
  serialNumber: number | bigint,
): Promise<NftOwnership | null> {
  const base = (config.marketAccess.mirrorUrl ?? 'https://testnet.mirrornode.hedera.com').replace(
    /\/$/,
    '',
  );
  const url = `${base}/api/v1/tokens/${tokenId}/nfts/${serialNumber.toString()}`;
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`mirror_node_unavailable:${res.status}`);
  const body = (await res.json()) as {
    account_id?: string;
    deleted?: boolean;
    token_id?: string;
    serial_number?: number;
  };
  if (!body.account_id) return null;
  return {
    accountId: body.account_id,
    deleted: body.deleted ?? false,
    tokenId: body.token_id ?? tokenId,
    serialNumber: body.serial_number ?? Number(serialNumber),
  };
}
