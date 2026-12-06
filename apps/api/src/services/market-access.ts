// In-window (Agentic Markets): HTS access credentials for paid listings.
// Built on hedera-agent-kit coreTokenPlugin (create/mint/transfer/associate),
// the same fee-handling path as the production HCS writes. A purchase of an
// access-enabled listing mints one NFT serial to the buyer (bearer pass until
// expiry). Verification is fail-closed against the mirror node. Issuance
// after payment is retryable, never silent.
import { AccountId, Client, PrivateKey } from '@hashgraph/sdk';
import { coreTokenPlugin } from 'hedera-agent-kit';
import type { Tool } from 'hedera-agent-kit';
import { query } from '../db/pool.js';
import { config } from '../config.js';
import { logger } from '../logger.js';
import { withRetry } from './retry.js';
import { readNftOwner } from './hedera-mirror.js';

const _tools: Tool[] = [...coreTokenPlugin.tools({})];

function parseOperatorKey(raw: string): PrivateKey {
  const t = (config.hedera.operatorKeyType ?? 'ecdsa').toLowerCase();
  if (t === 'ed25519') return PrivateKey.fromStringED25519(raw);
  return PrivateKey.fromStringECDSA(raw);
}

function operatorClient(): Client {
  const client = Client.forTestnet();
  if (!config.hedera.operatorId || !config.hedera.operatorKey) {
    throw new Error('hedera_not_configured');
  }
  client.setOperator(
    AccountId.fromString(config.hedera.operatorId),
    parseOperatorKey(config.hedera.operatorKey),
  );
  return client;
}

async function runTokenTool(method: string, arg: Record<string, unknown>): Promise<string> {
  const client = operatorClient();
  try {
    const tool = _tools.find((t) => t.method === method);
    if (!tool) throw new Error(`unknown tool ${method}`);
    const execute = tool.execute as unknown as (
      client: Client,
      config: object,
      args: unknown,
    ) => Promise<unknown>;
    const output = await withRetry(
      async () => {
        const ctrl = new AbortController();
        const timeout = setTimeout(() => ctrl.abort(), 60_000);
        try {
          return await execute(client, {}, arg);
        } finally {
          clearTimeout(timeout);
        }
      },
      { retries: 2, baseDelayMs: 2_000 },
    );
    return JSON.stringify(output);
  } finally {
    client.close();
  }
}

function extractTxId(result: string): string | null {
  try {
    const parsed = JSON.parse(result) as {
      raw?: { status?: string; transactionId?: string };
      humanMessage?: string;
    };
    if (parsed?.raw?.status === 'SUCCESS') {
      if (parsed.raw.transactionId) return String(parsed.raw.transactionId);
      const m = parsed.humanMessage?.match(/0\.0\.\d+@\d+\.\d+/);
      if (m) return m[0];
    }
    return null;
  } catch {
    const m = result.match(/0\.0\.\d+@\d+\.\d+/);
    return m ? m[0] : null;
  }
}

function extractTokenId(result: string): string | null {
  try {
    const parsed = JSON.parse(result) as {
      raw?: { status?: string; tokenId?: unknown };
      humanMessage?: string;
    };
    if (parsed?.raw?.status === 'SUCCESS') {
      const raw = parsed.raw.tokenId as
        | { shard?: unknown; realm?: unknown; num?: { low?: number } }
        | string
        | undefined;
      if (typeof raw === 'string' && /^0\.0\.\d+$/.test(raw)) return raw;
      if (
        raw &&
        typeof raw === 'object' &&
        (raw.num as { low?: number } | undefined)?.low !== undefined
      ) {
        return `0.0.${(raw.num as { low?: number }).low}`;
      }
      const m = parsed.humanMessage?.match(/Token ID: (0\.0\.\d+)/);
      if (m) return m[1];
    }
    return null;
  } catch {
    return null;
  }
}

export function isAccessConfigured(): boolean {
  return Boolean(
    config.marketAccess.enabled && config.hedera.operatorId && config.hedera.operatorKey,
  );
}

export interface AccessGrantRow {
  id: string;
  listing_id: string;
  payment_reference: string;
  buyer_account_id: string;
  token_id: string;
  serial_number: string | null;
  status: string;
  valid_from: string | null;
  valid_until: string | null;
  mint_tx_id: string | null;
  transfer_tx_id: string | null;
  error_reason: string | null;
}

/** Ensure one NFT collection exists for an access-enabled listing (idempotent). */
export async function ensureAccessCollection(
  listingId: string,
): Promise<{ tokenId: string; created: boolean; txId: string | null }> {
  const { rows } = await query<{
    id: string;
    slug: string;
    access_token_id: string | null;
    access_duration_seconds: number;
  }>(
    `SELECT id, slug, access_token_id, access_duration_seconds FROM market_listings WHERE id = $1`,
    [listingId],
  );
  const listing = rows[0];
  if (!listing) throw new Error('listing_not_found');
  if ((listing.access_duration_seconds ?? 0) <= 0) throw new Error('access_not_enabled');
  if (listing.access_token_id)
    return { tokenId: listing.access_token_id, created: false, txId: null };

  const symbol = `LNT${listing.slug}`
    .slice(0, 10)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  const result = await runTokenTool('create_non_fungible_token_tool', {
    tokenName: `LENITNES access ${listing.slug}`.slice(0, 100),
    tokenSymbol: symbol || 'LNTACC',
    maxSupply: 10_000,
    supplyType: 'finite',
    isSupplyKey: true,
  });
  const tokenId = extractTokenId(result);
  const txId = extractTxId(result);
  if (!tokenId) throw new Error(`token_create_failed:${result.slice(0, 200)}`);
  await query(
    `UPDATE market_listings SET access_token_id = $2, access_token_created_tx_id = $3, updated_at = now() WHERE id = $1`,
    [listingId, tokenId, txId],
  );
  return { tokenId, created: true, txId };
}

/** Post-settlement hook: insert pending grant, mint + transfer, mark issued. Retryable. */
export async function issueAccessGrant(input: {
  listingId: string;
  paymentReference: string;
  buyerAccountId: string;
  accessDurationSeconds: number;
  tokenId: string;
}): Promise<{ grantId: string; serial: number; mintTxId: string; transferTxId: string }> {
  const existing = await query<AccessGrantRow>(
    `SELECT * FROM market_access_grants WHERE payment_reference = $1`,
    [input.paymentReference],
  );
  if (existing.rows[0]?.status === 'issued') {
    return {
      grantId: existing.rows[0].id,
      serial: Number(existing.rows[0].serial_number),
      mintTxId: existing.rows[0].mint_tx_id ?? '',
      transferTxId: existing.rows[0].transfer_tx_id ?? '',
    };
  }

  const now = new Date();
  const validUntil = new Date(now.getTime() + input.accessDurationSeconds * 1000);
  // Compact metadata: HTS metadata limit is small; full data lives in Postgres/HCS.
  const uri = `lnt:${input.listingId.slice(0, 8)}:${input.paymentReference.slice(0, 8)}`;

  const { rows } = await query<{ id: string }>(
    `INSERT INTO market_access_grants
       (listing_id, payment_reference, buyer_account_id, token_id, status, valid_from, valid_until, metadata)
     VALUES ($1,$2,$3,$4,'pending',$5,$6,$7)
     ON CONFLICT (payment_reference) DO UPDATE SET updated_at = now()
     RETURNING id`,
    [
      input.listingId,
      input.paymentReference,
      input.buyerAccountId,
      input.tokenId,
      now.toISOString(),
      validUntil.toISOString(),
      {},
    ],
  );
  const grantId = rows[0].id;

  try {
    // Capture the pre-mint high-water mark before sending the mint. Mirror
    // indexing is sometimes fast enough that reading it after the mint would
    // already include the new serial and pollFreshSerial would wait forever.
    const preMintMax = (await newestSerial(input.tokenId)) ?? 0;
    const mintResult = await runTokenTool('mint_non_fungible_token_tool', {
      tokenId: input.tokenId,
      uris: [uri],
    });
    const mintTxId = extractTxId(mintResult);
    if (!mintTxId) throw new Error(`mint_failed:${mintResult.slice(0, 200)}`);
    // Serial: wait for a serial NEWER than the pre-mint max (mirror lags;
    // returning the newest immediately replays an already-issued serial on
    // reused collections). Then confirm treasury still owns it pre-transfer.
    const serial = await pollFreshSerial(input.tokenId, mintTxId, preMintMax);
    if (!serial) throw new Error('mint_no_serial');
    await assertTreasuryOwns(input.tokenId, serial);

    const transferResult = await runTokenTool('transfer_non_fungible_token_tool', {
      tokenId: input.tokenId,
      recipients: [{ recipientId: input.buyerAccountId, serialNumber: serial }],
      transactionMemo: `LENITNES access ${input.paymentReference.slice(0, 20)}`,
    });
    const transferTxId = extractTxId(transferResult);
    if (!transferTxId) throw new Error(`transfer_failed:${transferResult.slice(0, 200)}`);

    await query(
      `UPDATE market_access_grants
          SET status = 'issued', serial_number = $2, mint_tx_id = $3, transfer_tx_id = $4, updated_at = now()
        WHERE id = $1`,
      [grantId, serial, mintTxId, transferTxId],
    );
    return { grantId, serial, mintTxId, transferTxId };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.warn({ err, grantId }, 'access grant issuance failed (retryable)');
    await query(
      `UPDATE market_access_grants SET status = 'failed', error_reason = $2, updated_at = now() WHERE id = $1`,
      [grantId, message.slice(0, 500)],
    );
    throw err;
  }
}

function mirrorBase(): string {
  return (config.marketAccess.mirrorUrl ?? 'https://testnet.mirrornode.hedera.com').replace(
    /\/$/,
    '',
  );
}

export async function newestSerial(tokenId: string): Promise<number | null> {
  const res = await fetch(`${mirrorBase()}/api/v1/tokens/${tokenId}/nfts?order=desc&limit=1`);
  if (!res.ok) throw new Error(`mirror ${res.status}`);
  const body = (await res.json()) as { nfts?: Array<{ serial_number: number }> };
  return body.nfts?.[0]?.serial_number ?? null;
}

/** Wait for the serial minted by mintTxId: first serial strictly above prevMax. */
export async function pollFreshSerial(
  tokenId: string,
  mintTxId: string,
  prevMax: number,
): Promise<number | null> {
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      const serial = await newestSerial(tokenId);
      if (serial != null && serial > prevMax) {
        logger.info({ tokenId, mintTxId, serial, attempt }, 'fresh access serial indexed');
        return serial;
      }
    } catch (err) {
      logger.warn({ err, attempt }, 'mirror serial poll failed');
    }
    await new Promise((r) => setTimeout(r, 5_000));
  }
  return null;
}

/** Fail closed: never attempt a transfer the treasury does not own. */
export async function assertTreasuryOwns(tokenId: string, serial: number): Promise<void> {
  const treasury = config.hedera.operatorId;
  const res = await fetch(`${mirrorBase()}/api/v1/tokens/${tokenId}/nfts/${serial}`);
  if (!res.ok) throw new Error(`mirror nft ${res.status}`);
  const body = (await res.json()) as { account_id?: string; deleted?: boolean };
  if (body.deleted) throw new Error(`serial_${serial}_deleted`);
  if (treasury && body.account_id !== treasury) {
    throw new Error(`treasury_does_not_own_serial_${serial}`);
  }
}

/** Fail-closed verification: grant issued + unexpired + mirror says requester owns it. */
export async function verifyAccess(input: {
  listingId: string;
  accountId: string;
  serial: number;
}): Promise<{ ok: boolean; reason?: string; grantId?: string }> {
  const { rows } = await query<AccessGrantRow>(
    `SELECT g.*, l.access_duration_seconds
       FROM market_access_grants g
       JOIN market_listings l ON l.id = g.listing_id
      WHERE g.listing_id = $1 AND g.token_id = (SELECT access_token_id FROM market_listings WHERE id = $1)
        AND g.serial_number = $2 AND g.status = 'issued'`,
    [input.listingId, input.serial],
  );
  const grant = rows[0];
  if (!grant) return { ok: false, reason: 'grant_not_found' };
  if (grant.valid_until && new Date(grant.valid_until).getTime() < Date.now()) {
    return { ok: false, reason: 'grant_expired', grantId: grant.id };
  }
  let ownership;
  try {
    ownership = await readNftOwner(grant.token_id, input.serial);
  } catch {
    return { ok: false, reason: 'mirror_unavailable', grantId: grant.id };
  }
  if (!ownership || ownership.deleted)
    return { ok: false, reason: 'nft_not_found', grantId: grant.id };
  if (ownership.accountId !== input.accountId)
    return { ok: false, reason: 'not_owner', grantId: grant.id };
  return { ok: true, grantId: grant.id };
}

export async function getGrantByReference(
  paymentReference: string,
): Promise<AccessGrantRow | null> {
  const { rows } = await query<AccessGrantRow>(
    `SELECT * FROM market_access_grants WHERE payment_reference = $1`,
    [paymentReference],
  );
  return rows[0] ?? null;
}
