// In-window (Agentic Markets): Hedera mirror-node reads for HTS access
// verification. Fail-closed: any unknown/unavailable state rejects.
import { config } from '../config.js';

export interface NftOwnership {
  accountId: string;
  deleted: boolean;
  tokenId: string;
  serialNumber: number;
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
