import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import { query, withTransaction } from '../db/pool.js';
import { config } from '../config.js';
import { logger } from '../logger.js';
import { hederaProofService } from './proof-hedera.js';

// ─────────────────────────────────────────────────────────────
// Agentic market — seller/listing registry, marketplace-hosted
// seller signals, and HCS-auditable market events.
//
// The x402 facilitator stays generic: it verifies amount + payee from
// payment requirements. This module owns the market meaning of those
// requirements — which seller is being paid, for which listing, and how
// that trade becomes part of the public provenance record.
// ─────────────────────────────────────────────────────────────

export const HBAR_TINYBAR = 100_000_000n;

export interface MarketSellerRow {
  id: string;
  slug: string;
  name: string;
  description: string;
  payee_account_id: string;
  api_key_hash: string;
  hcs_topic_id: string | null;
  homepage_url: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface MarketListingRow {
  id: string;
  seller_id: string;
  slug: string;
  title: string;
  description: string;
  price_tinybar: string;
  asset: string;
  mime_type: string;
  output_schema: Record<string, unknown>;
  active: boolean;
  access_duration_seconds: number;
  access_token_id: string | null;
  access_token_created_tx_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface MarketSellerSignalRow {
  id: string;
  seller_id: string;
  listing_id: string;
  title: string;
  summary: string | null;
  payload: Record<string, unknown>;
  detected_at: string;
  hcs_tx_id: string | null;
  created_at: string;
}

export type MarketEventType =
  | 'seller_registered'
  | 'listing_created'
  | 'terms_changed'
  | 'signal_published'
  | 'trade_settled'
  | 'access_token_created'
  | 'access_granted'
  | 'access_grant_failed'
  | 'buyer_manifest'
  | 'challenge_created'
  | 'challenge_position_staked'
  | 'challenge_resolved'
  | 'challenge_payout_claimed';

export interface MarketEventRow {
  id: string;
  event_type: MarketEventType;
  seller_id: string | null;
  listing_id: string | null;
  seller_signal_id: string | null;
  payment_reference: string | null;
  hcs_status: 'pending' | 'anchored' | 'failed' | 'skipped';
  hcs_tx_id: string | null;
  hcs_error: string | null;
  payload: Record<string, unknown>;
  created_at: string;
  notarized_at: string | null;
}

export type PublicMarketSeller = Omit<MarketSellerRow, 'api_key_hash'> & {
  signal_count?: number;
  first_signal_at?: string | null;
  last_signal_at?: string | null;
  trade_count?: number;
  settled_trade_count?: number;
  volume_tinybar?: string;
  volume_hbar?: string;
  challenge_count?: number;
  resolved_challenge_count?: number;
  challenge_correct_count?: number;
  challenge_failed_count?: number;
  challenge_accuracy?: number | null;
  last_challenge_resolved_at?: string | null;
};

export type PublicMarketListing = Omit<MarketListingRow, 'price_tinybar'> & {
  price_tinybar: string;
  price_hbar: string;
  seller_slug?: string;
  seller_name?: string;
  seller_payee_account_id?: string;
};

export function tinybarToHbarString(value: string | bigint | number): string {
  const tinybar = BigInt(value);
  const negative = tinybar < 0n;
  const abs = negative ? -tinybar : tinybar;
  const whole = abs / HBAR_TINYBAR;
  const fraction = (abs % HBAR_TINYBAR).toString().padStart(8, '0').replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole.toString()}${fraction ? `.${fraction}` : ''}`;
}

export function hbarToTinybarExact(hbar: number): bigint {
  return BigInt(Math.round(hbar * Number(HBAR_TINYBAR)));
}

export function generateSellerApiKey(): string {
  return `lnt_seller_${crypto.randomBytes(24).toString('hex')}`;
}

export function hashSellerApiKey(apiKey: string): string {
  return crypto.createHash('sha256').update(apiKey).digest('hex');
}

function publicSeller(row: MarketSellerRow): PublicMarketSeller {
  const { api_key_hash: _apiKeyHash, ...rest } = row;
  return rest;
}

type ListingJoinedRow = MarketListingRow & {
  seller_slug?: string;
  seller_name?: string;
  seller_payee_account_id?: string;
  seller_hcs_topic_id?: string | null;
};

function publicListing(row: ListingJoinedRow): PublicMarketListing {
  return {
    ...row,
    price_tinybar: row.price_tinybar.toString(),
    price_hbar: tinybarToHbarString(row.price_tinybar),
  } as PublicMarketListing;
}

interface SellerStatsRow extends MarketSellerRow {
  signal_count: number;
  first_signal_at: string | null;
  last_signal_at: string | null;
  trade_count: number;
  settled_trade_count: number;
  volume_tinybar: string;
  challenge_count: number;
  resolved_challenge_count: number;
  challenge_correct_count: number;
  challenge_failed_count: number;
  last_challenge_resolved_at: string | null;
}

const SELLER_STATS_SELECT = `
  SELECT s.*,
         COALESCE(sig.signal_count, 0)::int AS signal_count,
         sig.first_signal_at,
         sig.last_signal_at,
         COALESCE(tr.trade_count, 0)::int AS trade_count,
         COALESCE(tr.settled_trade_count, 0)::int AS settled_trade_count,
         COALESCE(tr.volume_tinybar, 0)::text AS volume_tinybar,
         COALESCE(ch.challenge_count, 0)::int AS challenge_count,
         COALESCE(ch.resolved_challenge_count, 0)::int AS resolved_challenge_count,
         COALESCE(ch.challenge_correct_count, 0)::int AS challenge_correct_count,
         COALESCE(ch.challenge_failed_count, 0)::int AS challenge_failed_count,
         ch.last_challenge_resolved_at
    FROM market_sellers s
    LEFT JOIN LATERAL (
      SELECT COUNT(*)::int AS signal_count,
             MIN(detected_at) AS first_signal_at,
             MAX(detected_at) AS last_signal_at
        FROM market_seller_signals ms
       WHERE ms.seller_id = s.id
    ) sig ON true
    LEFT JOIN LATERAL (
      SELECT COUNT(*)::int AS trade_count,
             COUNT(*) FILTER (WHERE settlement_status = 'settled')::int AS settled_trade_count,
             COALESCE(SUM(amount_tinybar) FILTER (WHERE settlement_status = 'settled'), 0) AS volume_tinybar
        FROM x402_payments xp
       WHERE xp.seller_id = s.id
    ) tr ON true
    LEFT JOIN LATERAL (
      SELECT COUNT(*)::int AS challenge_count,
             COUNT(*) FILTER (WHERE status = 'resolved')::int AS resolved_challenge_count,
             COUNT(*) FILTER (WHERE outcome = 'yes')::int AS challenge_correct_count,
             COUNT(*) FILTER (WHERE outcome = 'no')::int AS challenge_failed_count,
             MAX(updated_at) FILTER (WHERE status = 'resolved') AS last_challenge_resolved_at
        FROM market_challenges mc
       WHERE mc.seller_id = s.id
    ) ch ON true
`;

function withSellerStats(row: SellerStatsRow): PublicMarketSeller {
  const resolvedChallenges = Number(row.resolved_challenge_count ?? 0);
  const correctChallenges = Number(row.challenge_correct_count ?? 0);
  return {
    ...publicSeller(row),
    signal_count: Number(row.signal_count ?? 0),
    first_signal_at: row.first_signal_at,
    last_signal_at: row.last_signal_at,
    trade_count: Number(row.trade_count ?? 0),
    settled_trade_count: Number(row.settled_trade_count ?? 0),
    volume_tinybar: row.volume_tinybar?.toString() ?? '0',
    volume_hbar: tinybarToHbarString(row.volume_tinybar ?? '0'),
    challenge_count: Number(row.challenge_count ?? 0),
    resolved_challenge_count: resolvedChallenges,
    challenge_correct_count: correctChallenges,
    challenge_failed_count: Number(row.challenge_failed_count ?? 0),
    challenge_accuracy: resolvedChallenges > 0 ? correctChallenges / resolvedChallenges : null,
    last_challenge_resolved_at: row.last_challenge_resolved_at,
  };
}

async function insertMarketEvent(
  client: PoolClient | null,
  input: {
    eventType: MarketEventType;
    sellerId?: string | null;
    listingId?: string | null;
    sellerSignalId?: string | null;
    paymentReference?: string | null;
    payload?: Record<string, unknown>;
  },
): Promise<string> {
  const sql = `INSERT INTO market_events
       (event_type, seller_id, listing_id, seller_signal_id, payment_reference, payload)
     VALUES ($1,$2,$3,$4,$5,$6)
     RETURNING id`;
  const params = [
    input.eventType,
    input.sellerId ?? null,
    input.listingId ?? null,
    input.sellerSignalId ?? null,
    input.paymentReference ?? null,
    input.payload ?? {},
  ];
  const result = client
    ? await client.query<{ id: string }>(sql, params)
    : await query<{ id: string }>(sql, params);
  return result.rows[0].id;
}

export interface CreateSellerInput {
  slug: string;
  name: string;
  description?: string;
  payeeAccountId: string;
  hcsTopicId?: string | null;
  homepageUrl?: string | null;
  metadata?: Record<string, unknown>;
}

export async function createSeller(
  input: CreateSellerInput,
): Promise<{ seller: PublicMarketSeller; apiKey: string; eventId: string }> {
  const apiKey = generateSellerApiKey();
  const apiKeyHash = hashSellerApiKey(apiKey);

  return withTransaction(async (client) => {
    const { rows } = await client.query<MarketSellerRow>(
      `INSERT INTO market_sellers
         (slug, name, description, payee_account_id, api_key_hash, hcs_topic_id, homepage_url, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       RETURNING *`,
      [
        input.slug,
        input.name,
        input.description ?? '',
        input.payeeAccountId,
        apiKeyHash,
        input.hcsTopicId ?? null,
        input.homepageUrl ?? null,
        input.metadata ?? {},
      ],
    );
    const seller = rows[0];
    const eventId = await insertMarketEvent(client, {
      eventType: 'seller_registered',
      sellerId: seller.id,
      payload: {
        seller_slug: seller.slug,
        name: seller.name,
        payee_account_id: seller.payee_account_id,
      },
    });
    return { seller: publicSeller(seller), apiKey, eventId };
  });
}

export interface PatchSellerInput {
  name?: string;
  description?: string;
  payeeAccountId?: string;
  hcsTopicId?: string | null;
  homepageUrl?: string | null;
  metadata?: Record<string, unknown>;
}

export async function updateSeller(
  seller: MarketSellerRow,
  input: PatchSellerInput,
): Promise<{ seller: PublicMarketSeller; eventId: string }> {
  return withTransaction(async (client) => {
    const assignments: string[] = [];
    const values: unknown[] = [seller.id];
    const add = (column: string, value: unknown) => {
      values.push(value);
      assignments.push(`${column} = $${values.length}`);
    };

    if (input.name !== undefined) add('name', input.name);
    if (input.description !== undefined) add('description', input.description);
    if (input.payeeAccountId !== undefined) add('payee_account_id', input.payeeAccountId);
    if (input.hcsTopicId !== undefined) add('hcs_topic_id', input.hcsTopicId);
    if (input.homepageUrl !== undefined) add('homepage_url', input.homepageUrl);
    if (input.metadata !== undefined) add('metadata', input.metadata);

    if (assignments.length === 0) {
      return { seller: publicSeller(seller), eventId: '' };
    }

    const { rows } = await client.query<MarketSellerRow>(
      `UPDATE market_sellers
          SET ${assignments.join(', ')}, updated_at = now()
        WHERE id = $1
        RETURNING *`,
      values,
    );
    const updated = rows[0];
    const eventId = await insertMarketEvent(client, {
      eventType: 'terms_changed',
      sellerId: seller.id,
      payload: {
        seller_slug: seller.slug,
        before: {
          name: seller.name,
          payee_account_id: seller.payee_account_id,
          hcs_topic_id: seller.hcs_topic_id,
          homepage_url: seller.homepage_url,
        },
        after: {
          name: updated.name,
          payee_account_id: updated.payee_account_id,
          hcs_topic_id: updated.hcs_topic_id,
          homepage_url: updated.homepage_url,
        },
      },
    });
    return { seller: publicSeller(updated), eventId };
  });
}

export async function findSellerByApiKey(apiKey: string): Promise<MarketSellerRow | null> {
  const hash = hashSellerApiKey(apiKey);
  const { rows } = await query<MarketSellerRow>(
    `SELECT * FROM market_sellers WHERE api_key_hash = $1`,
    [hash],
  );
  return rows[0] ?? null;
}

export async function listSellers(): Promise<PublicMarketSeller[]> {
  const { rows } = await query<SellerStatsRow>(`${SELLER_STATS_SELECT} ORDER BY s.created_at DESC`);
  return rows.map(withSellerStats);
}

export async function getSellerBySlug(slug: string): Promise<PublicMarketSeller | null> {
  const { rows } = await query<SellerStatsRow>(`${SELLER_STATS_SELECT} WHERE s.slug = $1`, [slug]);
  return rows[0] ? withSellerStats(rows[0]) : null;
}

export interface CreateListingInput {
  slug: string;
  title: string;
  description?: string;
  priceTinybar: bigint;
  outputSchema?: Record<string, unknown>;
  active?: boolean;
}

export async function createListing(
  seller: MarketSellerRow,
  input: CreateListingInput,
): Promise<{ listing: PublicMarketListing; eventId: string }> {
  return withTransaction(async (client) => {
    const { rows } = await client.query<MarketListingRow>(
      `INSERT INTO market_listings
         (seller_id, slug, title, description, price_tinybar, output_schema, active)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING *`,
      [
        seller.id,
        input.slug,
        input.title,
        input.description ?? '',
        input.priceTinybar.toString(),
        input.outputSchema ?? {},
        input.active ?? true,
      ],
    );
    const listing = rows[0];
    const eventId = await insertMarketEvent(client, {
      eventType: 'listing_created',
      sellerId: seller.id,
      listingId: listing.id,
      payload: {
        seller_slug: seller.slug,
        listing_slug: listing.slug,
        title: listing.title,
        price_tinybar: listing.price_tinybar.toString(),
        price_hbar: tinybarToHbarString(listing.price_tinybar),
        payee_account_id: seller.payee_account_id,
      },
    });
    return { listing: publicListing(listing), eventId };
  });
}

export interface PatchListingInput {
  title?: string;
  description?: string;
  priceTinybar?: bigint;
  outputSchema?: Record<string, unknown>;
  active?: boolean;
}

export async function updateListing(
  seller: MarketSellerRow,
  listingId: string,
  input: PatchListingInput,
): Promise<{ listing: PublicMarketListing; eventId: string } | null> {
  return withTransaction(async (client) => {
    const { rows: beforeRows } = await client.query<MarketListingRow>(
      `SELECT * FROM market_listings WHERE id = $1 AND seller_id = $2`,
      [listingId, seller.id],
    );
    const before = beforeRows[0];
    if (!before) return null;

    const { rows } = await client.query<MarketListingRow>(
      `UPDATE market_listings
          SET title = COALESCE($3, title),
              description = COALESCE($4, description),
              price_tinybar = COALESCE($5, price_tinybar),
              output_schema = COALESCE($6, output_schema),
              active = COALESCE($7, active),
              updated_at = now()
        WHERE id = $1 AND seller_id = $2
        RETURNING *`,
      [
        listingId,
        seller.id,
        input.title ?? null,
        input.description ?? null,
        input.priceTinybar?.toString() ?? null,
        input.outputSchema ?? null,
        input.active ?? null,
      ],
    );
    const listing = rows[0];
    const eventId = await insertMarketEvent(client, {
      eventType: 'terms_changed',
      sellerId: seller.id,
      listingId: listing.id,
      payload: {
        seller_slug: seller.slug,
        listing_slug: listing.slug,
        before: {
          title: before.title,
          price_tinybar: before.price_tinybar.toString(),
          active: before.active,
        },
        after: {
          title: listing.title,
          price_tinybar: listing.price_tinybar.toString(),
          active: listing.active,
        },
      },
    });
    return { listing: publicListing(listing), eventId };
  });
}

export async function listListings(options?: {
  includeInactive?: boolean;
}): Promise<PublicMarketListing[]> {
  const includeInactive = options?.includeInactive ?? false;
  const { rows } = await query<ListingJoinedRow>(
    `SELECT l.*, s.slug AS seller_slug, s.name AS seller_name,
            s.payee_account_id AS seller_payee_account_id
       FROM market_listings l
       JOIN market_sellers s ON s.id = l.seller_id
      ${includeInactive ? '' : 'WHERE l.active = true'}
      ORDER BY l.created_at DESC`,
  );
  return rows.map(publicListing);
}

export type MarketListingWithSeller = PublicMarketListing & {
  seller_payee_account_id: string;
  seller_hcs_topic_id?: string | null;
};

export async function getListingBySlug(slug: string): Promise<MarketListingWithSeller | null> {
  const { rows } = await query<ListingJoinedRow>(
    `SELECT l.*, s.slug AS seller_slug, s.name AS seller_name,
            s.payee_account_id AS seller_payee_account_id,
            s.hcs_topic_id AS seller_hcs_topic_id
       FROM market_listings l
       JOIN market_sellers s ON s.id = l.seller_id
      WHERE l.slug = $1`,
    [slug],
  );
  return rows[0] ? (publicListing(rows[0]) as MarketListingWithSeller) : null;
}

export async function listListingsForSeller(sellerId: string): Promise<PublicMarketListing[]> {
  const { rows } = await query<ListingJoinedRow>(
    `SELECT l.*, s.slug AS seller_slug, s.name AS seller_name,
            s.payee_account_id AS seller_payee_account_id
       FROM market_listings l
       JOIN market_sellers s ON s.id = l.seller_id
      WHERE l.seller_id = $1
      ORDER BY l.created_at DESC`,
    [sellerId],
  );
  return rows.map(publicListing);
}

export interface CreateSellerSignalInput {
  listingId?: string;
  listingSlug?: string;
  title: string;
  summary?: string | null;
  payload?: Record<string, unknown>;
  detectedAt?: string | null;
}

export async function createSellerSignal(
  seller: MarketSellerRow,
  input: CreateSellerSignalInput,
): Promise<{ signal: MarketSellerSignalRow; eventId: string } | null> {
  return withTransaction(async (client) => {
    const { rows: listingRows } = await client.query<MarketListingRow>(
      `SELECT * FROM market_listings
        WHERE seller_id = $1 AND (${input.listingId ? 'id = $2' : 'slug = $2'})`,
      [seller.id, input.listingId ?? input.listingSlug],
    );
    const listing = listingRows[0];
    if (!listing) return null;

    const detectedAt = input.detectedAt ? new Date(input.detectedAt) : new Date();
    const { rows } = await client.query<MarketSellerSignalRow>(
      `INSERT INTO market_seller_signals
         (seller_id, listing_id, title, summary, payload, detected_at)
       VALUES ($1,$2,$3,$4,$5,$6)
       RETURNING *`,
      [seller.id, listing.id, input.title, input.summary ?? null, input.payload ?? {}, detectedAt],
    );
    const signal = rows[0];
    const eventId = await insertMarketEvent(client, {
      eventType: 'signal_published',
      sellerId: seller.id,
      listingId: listing.id,
      sellerSignalId: signal.id,
      payload: {
        seller_slug: seller.slug,
        listing_slug: listing.slug,
        seller_signal_id: signal.id,
        title: signal.title,
        detected_at: signal.detected_at,
      },
    });
    return { signal, eventId };
  });
}

export async function listListingSignals(
  listingId: string,
  limit = 20,
): Promise<MarketSellerSignalRow[]> {
  const { rows } = await query<MarketSellerSignalRow>(
    `SELECT * FROM market_seller_signals
      WHERE listing_id = $1
      ORDER BY detected_at DESC
      LIMIT $2`,
    [listingId, Math.min(Math.max(limit, 1), 100)],
  );
  return rows;
}

export async function listRecentMarketEvents(
  limit = 50,
): Promise<Array<MarketEventRow & Record<string, unknown>>> {
  const { rows } = await query<MarketEventRow & Record<string, unknown>>(
    `SELECT e.*, s.slug AS seller_slug, s.name AS seller_name, l.slug AS listing_slug
       FROM market_events e
       LEFT JOIN market_sellers s ON s.id = e.seller_id
       LEFT JOIN market_listings l ON l.id = e.listing_id
      ORDER BY e.created_at DESC
      LIMIT $1`,
    [Math.min(Math.max(limit, 1), 200)],
  );
  return rows;
}

export async function listMarketEventsForSeller(
  sellerId: string,
  limit = 20,
): Promise<Array<MarketEventRow & Record<string, unknown>>> {
  const { rows } = await query<MarketEventRow & Record<string, unknown>>(
    `SELECT e.*, s.slug AS seller_slug, s.name AS seller_name, l.slug AS listing_slug
       FROM market_events e
       LEFT JOIN market_sellers s ON s.id = e.seller_id
       LEFT JOIN market_listings l ON l.id = e.listing_id
      WHERE e.seller_id = $1
      ORDER BY e.created_at DESC
      LIMIT $2`,
    [sellerId, Math.min(Math.max(limit, 1), 100)],
  );
  return rows;
}

async function getMarketEvent(
  eventId: string,
): Promise<(MarketEventRow & Record<string, unknown>) | null> {
  const { rows } = await query<MarketEventRow & Record<string, unknown>>(
    `SELECT e.*, s.slug AS seller_slug, s.name AS seller_name, s.hcs_topic_id AS seller_hcs_topic_id,
            l.slug AS listing_slug
       FROM market_events e
       LEFT JOIN market_sellers s ON s.id = e.seller_id
       LEFT JOIN market_listings l ON l.id = e.listing_id
      WHERE e.id = $1`,
    [eventId],
  );
  return rows[0] ?? null;
}

async function markEventHcs(
  eventId: string,
  status: 'anchored' | 'failed' | 'skipped',
  txId: string | null,
  error: string | null,
): Promise<void> {
  await query(
    `UPDATE market_events
        SET hcs_status = $2,
            hcs_tx_id = $3,
            hcs_error = $4,
            notarized_at = CASE WHEN $2 = 'anchored' THEN now() ELSE notarized_at END
      WHERE id = $1`,
    [eventId, status, txId, error],
  );
  if (txId) {
    await query(
      `UPDATE market_seller_signals
          SET hcs_tx_id = $2
        WHERE id = (SELECT seller_signal_id FROM market_events WHERE id = $1)
          AND hcs_tx_id IS NULL`,
      [eventId, txId],
    ).catch(() => undefined);
  }
}

function canonicalizeForHash(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalizeForHash);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map((k) => [k, canonicalizeForHash((value as Record<string, unknown>)[k])]),
    );
  }
  return value;
}

export function marketPayloadHash(payload: Record<string, unknown>): string {
  return (
    '0x' +
    crypto
      .createHash('sha256')
      .update(JSON.stringify(canonicalizeForHash(payload)))
      .digest('hex')
  );
}

function compactPayloadForHcs(payload: Record<string, unknown>): Record<string, unknown> {
  const keep = [
    'challenge_id',
    'position_id',
    'participant',
    'buyer',
    'seller_slug',
    'listing_slug',
    'side',
    'amount_tinybar',
    'payout_amount_tinybar',
    'stake_tx_id',
    'payout_tx_id',
    'resolve_tx_id',
    'evidence_hash',
    'token_id',
    'serial_number',
    'decision_inputs_hash',
    'hbar_transfer_tx_id',
    'hcs_receipt_tx_id',
    'access_token_id',
    'access_serial',
    'verification',
    'payment_verification',
  ];
  return Object.fromEntries(
    keep
      .filter((k) => payload[k] !== undefined)
      .map((k) => {
        const v = payload[k];
        return [
          k,
          typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' || v === null
            ? v
            : JSON.stringify(v).slice(0, 160),
        ];
      }),
  );
}

/**
 * Best-effort HCS notarization for a market event. The event row is the
 * visible state machine: pending → anchored | failed | skipped. A failure
 * must remain inspectable instead of silently disappearing. HCS messages are
 * small; when a rich payload would exceed the practical message budget, the
 * anchored message carries a canonical payload hash plus key identifiers.
 */
export async function notarizeMarketEvent(eventId: string): Promise<void> {
  const event = await getMarketEvent(eventId);
  if (!event) return;

  const topicId =
    (event.seller_hcs_topic_id as string | null) ?? config.x402Merchant.hcsTopicId ?? null;
  if (
    !topicId ||
    !config.hedera.operatorId ||
    !config.hedera.operatorKey ||
    !hederaProofService.writeHcsMessage
  ) {
    await markEventHcs(eventId, 'skipped', null, 'hedera_not_configured');
    return;
  }

  try {
    const payloadHash = marketPayloadHash(event.payload);
    const baseMessage = {
      kind: 'lenitnes-market-event',
      version: 1,
      event_type: event.event_type,
      event_id: event.id,
      seller_id: event.seller_id,
      seller_slug: event.seller_slug ?? null,
      listing_id: event.listing_id,
      listing_slug: event.listing_slug ?? null,
      seller_signal_id: event.seller_signal_id,
      payment_reference: event.payment_reference,
      payload_sha256: payloadHash,
      created_at: event.created_at,
    };
    const fullMessage = { ...baseMessage, payload: event.payload };
    const message =
      Buffer.byteLength(JSON.stringify(fullMessage), 'utf8') <= 950
        ? fullMessage
        : {
            ...baseMessage,
            payload: compactPayloadForHcs(event.payload),
            payload_omitted: true,
            payload_canonicalization:
              'sha256 over recursively key-sorted JSON; full payload in market_events API',
          };
    const result = await hederaProofService.writeHcsMessage(message, {
      topicId,
      memo: `LENITNES market ${event.event_type}`,
    });

    if (!result.hederaTxId) {
      await markEventHcs(eventId, 'failed', null, 'hcs_write_returned_no_transaction_id');
      return;
    }
    await markEventHcs(eventId, 'anchored', result.hederaTxId, null);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.warn({ err, eventId }, 'market event HCS notarization failed');
    await markEventHcs(eventId, 'failed', null, message.slice(0, 500));
  }
}

export async function recordMarketEvent(input: {
  eventType: MarketEventType;
  sellerId?: string | null;
  listingId?: string | null;
  sellerSignalId?: string | null;
  paymentReference?: string | null;
  payload?: Record<string, unknown>;
}): Promise<string> {
  const eventId = await insertMarketEvent(null, {
    eventType: input.eventType,
    sellerId: input.sellerId,
    listingId: input.listingId,
    sellerSignalId: input.sellerSignalId,
    paymentReference: input.paymentReference,
    payload: input.payload,
  });
  await notarizeMarketEvent(eventId);
  return eventId;
}

export async function attributePaymentToMarket(
  paymentReference: string,
  sellerId: string,
  listingId: string,
): Promise<void> {
  await query(
    `UPDATE x402_payments
        SET seller_id = $2,
            listing_id = $3
      WHERE payment_reference = $1`,
    [paymentReference, sellerId, listingId],
  );
}

export async function recordTradeSettlement(input: {
  paymentReference: string;
  sellerId: string;
  listingId: string;
  sellerSlug: string;
  listingSlug: string;
  payer: string;
  payee: string;
  amountTinybar: string;
  hederaTxId: string;
  paymentHcsTxId?: string | null;
}): Promise<string> {
  await attributePaymentToMarket(input.paymentReference, input.sellerId, input.listingId);
  const eventId = await insertMarketEvent(null, {
    eventType: 'trade_settled',
    sellerId: input.sellerId,
    listingId: input.listingId,
    paymentReference: input.paymentReference,
    payload: {
      seller_slug: input.sellerSlug,
      listing_slug: input.listingSlug,
      payer: input.payer,
      payee: input.payee,
      amount_tinybar: input.amountTinybar,
      amount_hbar: tinybarToHbarString(input.amountTinybar),
      hedera_tx_id: input.hederaTxId,
      payment_hcs_tx_id: input.paymentHcsTxId ?? null,
    },
  });
  await notarizeMarketEvent(eventId);
  return eventId;
}

// ── Public P&L / treasury ledger (read-only) ────────────────────
// Internal vs external split: any payer that holds our access passes or
// challenge positions (plus the operator) is a known demo counterparty.
// External revenue is the Most Profitable signal; everything else is
// labeled demo rather than implied.
export interface MarketLedger {
  revenue: {
    trades: number;
    revenue_tinybar: string;
    revenue_hbar: string;
    internal_hbar: string;
    external_hbar: string;
    external_trades: number;
    internal_payers: string[];
  };
  stakes: {
    yes_pool_hbar: string;
    no_pool_hbar: string;
    paid_out_hbar: string;
    open_challenges: number;
    resolved_challenges: number;
    positions: number;
  };
  passes: { issued: number; grants: number };
  hcs: { anchored_events: number };
  by_listing: Array<{
    slug: string;
    title: string;
    trades: number;
    revenue_hbar: string;
  }>;
  /** Cumulative market-feed revenue in HBAR, oldest → newest (sparkline). */
  revenue_series: number[];
  recent_payouts: Array<{
    challenge_id: string;
    participant_account_id: string;
    side: string;
    payout_hbar: string;
    payout_tx_id: string | null;
    claimed_at: string;
  }>;
}

/** Pure revenue split (unit-tested): external = total − internal. */
export function buildLedgerRevenue(input: {
  trades: number;
  revenueTinybar: bigint;
  internalTinybar: bigint;
  externalTrades: number;
  internalPayers: string[];
}): MarketLedger['revenue'] {
  const total = input.revenueTinybar;
  const internal = input.internalTinybar > total ? total : input.internalTinybar;
  return {
    trades: input.trades,
    revenue_tinybar: total.toString(),
    revenue_hbar: tinybarToHbarString(total),
    internal_hbar: tinybarToHbarString(internal),
    external_hbar: tinybarToHbarString(total - internal),
    external_trades: input.externalTrades,
    internal_payers: input.internalPayers,
  };
}

export async function getMarketLedger(): Promise<MarketLedger> {
  const operatorId = config.hedera.operatorId ?? '';
  // Internal/common-control accounts must be configured explicitly. Owning an
  // access pass or joining a challenge is market participation, not evidence
  // that the participant is builder-controlled; inferring it would make real
  // external revenue impossible to represent.
  const configured = config.marketAccess.internalPayers ?? [];
  const internalPayers = [...new Set([operatorId, ...configured].filter(Boolean))];

  const { rows: rev } = await query<{
    trades: string;
    revenue_tinybar: string;
    internal_tinybar: string;
    external_trades: string;
  }>(
    `SELECT COUNT(*)::text AS trades,
            COALESCE(SUM(amount_tinybar), 0)::text AS revenue_tinybar,
            COALESCE(SUM(amount_tinybar) FILTER (WHERE payer = ANY ($1)), 0)::text AS internal_tinybar,
            COUNT(*) FILTER (WHERE NOT (payer = ANY ($1)))::text AS external_trades
       FROM x402_payments
      WHERE settlement_status = 'settled'
        AND resource LIKE '/market/listings/%/feed'`,
    [internalPayers],
  );
  const r = rev[0] ?? {
    trades: '0',
    revenue_tinybar: '0',
    internal_tinybar: '0',
    external_trades: '0',
  };
  const revenueTiny = BigInt(r.revenue_tinybar);
  const internalTiny = BigInt(r.internal_tinybar);

  const { rows: byListing } = await query<{
    slug: string;
    title: string;
    trades: string;
    revenue_tinybar: string;
  }>(
    `SELECT l.slug, l.title, COUNT(p.*)::text AS trades,
            COALESCE(SUM(p.amount_tinybar), 0)::text AS revenue_tinybar
       FROM x402_payments p
       JOIN market_listings l
         ON p.resource = '/market/listings/' || l.slug || '/feed'
      WHERE p.settlement_status = 'settled'
      GROUP BY l.slug, l.title ORDER BY SUM(p.amount_tinybar) DESC`,
  );

  const { rows: st } = await query<{
    yes_tinybar: string;
    no_tinybar: string;
    paid_tinybar: string;
    positions: string;
  }>(
    `SELECT COALESCE(SUM(amount_tinybar) FILTER (WHERE side = 'yes' AND status <> 'failed'), 0)::text AS yes_tinybar,
            COALESCE(SUM(amount_tinybar) FILTER (WHERE side = 'no' AND status <> 'failed'), 0)::text AS no_tinybar,
            COALESCE(SUM(payout_amount_tinybar) FILTER (WHERE status = 'claimed'), 0)::text AS paid_tinybar,
            COUNT(*) FILTER (WHERE status <> 'failed')::text AS positions
       FROM market_challenge_positions`,
  );
  const { rows: ch } = await query<{
    open_challenges: string;
    resolved_challenges: string;
  }>(
    `SELECT COUNT(*) FILTER (WHERE status = 'open')::text AS open_challenges,
            COUNT(*) FILTER (WHERE status = 'resolved')::text AS resolved_challenges
       FROM market_challenges`,
  );
  const s = st[0] ?? { yes_tinybar: '0', no_tinybar: '0', paid_tinybar: '0', positions: '0' };
  const c = ch[0] ?? { open_challenges: '0', resolved_challenges: '0' };

  const { rows: passes } = await query<{ issued: string; grants: string }>(`
    SELECT COUNT(*) FILTER (WHERE status = 'issued')::text AS issued,
           COUNT(*)::text AS grants FROM market_access_grants`);
  const { rows: hcs } = await query<{ anchored: string }>(`
    SELECT COUNT(*)::text AS anchored FROM market_events WHERE hcs_status = 'anchored'`);
  const { rows: series } = await query<{ amount_tinybar: string }>(`
    SELECT amount_tinybar::text FROM x402_payments
     WHERE settlement_status = 'settled'
       AND resource LIKE '/market/listings/%/feed'
     ORDER BY created_at ASC LIMIT 200`);
  let cumulative = 0;
  const revenueSeries = series.map((row) => {
    cumulative += Number(row.amount_tinybar) / 100_000_000;
    return Math.round(cumulative * 1e8) / 1e8;
  });
  const { rows: payouts } = await query<{
    challenge_id: string;
    participant_account_id: string;
    side: string;
    payout_amount_tinybar: string | null;
    payout_tx_id: string | null;
    updated_at: string;
  }>(
    `SELECT challenge_id, participant_account_id, side, payout_amount_tinybar,
            payout_tx_id, updated_at
       FROM market_challenge_positions
      WHERE status = 'claimed' ORDER BY updated_at DESC LIMIT 10`,
  );

  return {
    revenue: buildLedgerRevenue({
      trades: Number(r.trades),
      revenueTinybar: revenueTiny,
      internalTinybar: internalTiny,
      externalTrades: Number(r.external_trades),
      internalPayers,
    }),
    stakes: {
      yes_pool_hbar: tinybarToHbarString(s.yes_tinybar),
      no_pool_hbar: tinybarToHbarString(s.no_tinybar),
      paid_out_hbar: tinybarToHbarString(s.paid_tinybar ?? '0'),
      open_challenges: Number(c.open_challenges),
      resolved_challenges: Number(c.resolved_challenges),
      positions: Number(s.positions),
    },
    passes: {
      issued: Number(passes[0]?.issued ?? '0'),
      grants: Number(passes[0]?.grants ?? '0'),
    },
    hcs: { anchored_events: Number(hcs[0]?.anchored ?? '0') },
    by_listing: byListing.map((row) => ({
      slug: row.slug,
      title: row.title,
      trades: Number(row.trades),
      revenue_hbar: tinybarToHbarString(row.revenue_tinybar),
    })),
    revenue_series: revenueSeries,
    recent_payouts: payouts.map((p) => ({
      challenge_id: p.challenge_id,
      participant_account_id: p.participant_account_id,
      side: p.side,
      payout_hbar: tinybarToHbarString(p.payout_amount_tinybar ?? '0'),
      payout_tx_id: p.payout_tx_id,
      claimed_at: p.updated_at,
    })),
  };
}
