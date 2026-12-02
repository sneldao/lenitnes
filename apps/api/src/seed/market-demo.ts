// Seed the agentic-market thin slice with two LENITNES-backed sellers,
// two independently priced listings, and marketplace-hosted signals.
// Idempotent by seller/listing slug. Generated seller keys are written to
// apps/api/.market-seed-keys.json (gitignored) because hashes are stored in DB.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { query, pool } from '../db/pool.js';
import { config } from '../config.js';
import {
  createSeller,
  createListing,
  createSellerSignal,
  notarizeMarketEvent,
  hbarToTinybarExact,
  type MarketSellerRow,
  type MarketListingRow,
  type MarketSellerSignalRow,
} from '../services/market.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const KEY_FILE =
  process.env.MARKET_SEED_KEY_FILE ?? path.resolve(__dirname, '../../.market-seed-keys.json');
const SELLER_ACCOUNTS_FILE = path.resolve(__dirname, '../../../.x402-market-sellers.json');
const defaultPayee = config.x402Merchant.payee ?? config.hedera.operatorId ?? '0.0.0';

function provisionedSellerPayee(slug: string): string | null {
  if (!fs.existsSync(SELLER_ACCOUNTS_FILE)) return null;
  try {
    const accounts = JSON.parse(fs.readFileSync(SELLER_ACCOUNTS_FILE, 'utf8')) as Record<
      string,
      { accountId?: string }
    >;
    return accounts[slug]?.accountId ?? null;
  } catch {
    return null;
  }
}

function sellerPayee(slug: string, envValue: string | undefined): string {
  return envValue ?? provisionedSellerPayee(slug) ?? defaultPayee;
}

const SELLERS = [
  {
    slug: 'lenitnes-markets',
    name: 'LENITNES Markets',
    description: 'Pre-registered machine judgment on consensus-critical software changes.',
    payeeAccountId: sellerPayee('lenitnes-markets', process.env.MARKET_MARKETS_PAYEE),
    metadata: { nativeDomain: 'code', vertical: 'markets' },
    listing: {
      slug: 'market-signals-feed',
      title: 'Market signal feed',
      description: 'Timestamped LENITNES market signals with public provenance.',
      priceHbar: 0.1,
    },
  },
  {
    slug: 'lenitnes-research',
    name: 'LENITNES Research',
    description: 'Research software alerts scored against adjudicated published-record outcomes.',
    payeeAccountId: sellerPayee('lenitnes-research', process.env.MARKET_RESEARCH_PAYEE),
    metadata: { nativeDomain: 'science', vertical: 'research' },
    listing: {
      slug: 'research-alerts-feed',
      title: 'Research alert feed',
      description: 'Prospective research-software alerts with evaluation-mode separation.',
      priceHbar: 0.2,
    },
  },
] as const;

async function sellerRow(slug: string): Promise<MarketSellerRow | null> {
  const { rows } = await query<MarketSellerRow>(`SELECT * FROM market_sellers WHERE slug = $1`, [
    slug,
  ]);
  return rows[0] ?? null;
}

async function listingRow(slug: string): Promise<MarketListingRow | null> {
  const { rows } = await query<MarketListingRow>(`SELECT * FROM market_listings WHERE slug = $1`, [
    slug,
  ]);
  return rows[0] ?? null;
}

async function main() {
  const keys: Record<string, string> = fs.existsSync(KEY_FILE)
    ? JSON.parse(fs.readFileSync(KEY_FILE, 'utf8'))
    : {};

  for (const seed of SELLERS) {
    let seller = await sellerRow(seed.slug);
    if (!seller) {
      const created = await createSeller({
        slug: seed.slug,
        name: seed.name,
        description: seed.description,
        payeeAccountId: seed.payeeAccountId,
        metadata: seed.metadata,
      });
      await notarizeMarketEvent(created.eventId);
      keys[seed.slug] = created.apiKey;
      seller = await sellerRow(seed.slug);
      console.log(`seller created: ${seed.slug}`);
    }

    let listing = await listingRow(seed.listing.slug);
    if (!listing && seller) {
      const created = await createListing(seller, {
        slug: seed.listing.slug,
        title: seed.listing.title,
        description: seed.listing.description,
        priceTinybar: hbarToTinybarExact(seed.listing.priceHbar),
        outputSchema: {
          type: 'array',
          items: {
            type: 'object',
            required: ['id', 'title', 'detected_at', 'payload'],
          },
        },
      });
      await notarizeMarketEvent(created.eventId);
      listing = await listingRow(seed.listing.slug);
      console.log(`listing created: ${seed.listing.slug}`);
    }

    if (seller && listing) {
      const { rows } = await query<MarketSellerSignalRow>(
        `SELECT * FROM market_seller_signals WHERE listing_id = $1 LIMIT 1`,
        [listing.id],
      );
      if (!rows[0]) {
        const created = await createSellerSignal(seller, {
          listingId: listing.id,
          title: `${seed.name} seed signal`,
          summary:
            'Initial marketplace-hosted signal used to demonstrate provenance-aware paid discovery.',
          payload: {
            seeded: true,
            vertical: seed.metadata.vertical,
            claim: 'Marketplace intelligence is timestamped before purchase.',
          },
        });
        if (created) await notarizeMarketEvent(created.eventId);
        console.log(`signal created for: ${seed.listing.slug}`);
      }
    }
  }

  try {
    fs.writeFileSync(KEY_FILE, JSON.stringify(keys, null, 2), { mode: 0o600 });
    console.log(`seller API keys written to ${KEY_FILE}`);
  } catch (err) {
    // In the production image /app is intentionally read-only for the node
    // user. Seeding is still valid without seller-key persistence; operators
    // can set MARKET_SEED_KEY_FILE to a writable path when they need the keys.
    console.warn(`warning: could not persist seller API keys to ${KEY_FILE}:`, err);
  }
  console.log('market demo seed complete');
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
    // The Hedera SDK client intentionally keeps mirror/node channels open;
    // this is a one-shot seed script, so exit once the DB pool is closed.
    process.exit(process.exitCode ?? 0);
  });
