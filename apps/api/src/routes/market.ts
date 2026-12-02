import { Router, type Request, type Response } from 'express';
import { validate } from '../middleware/validate.js';
import {
  createMarketSellerSchema,
  patchMarketSellerSchema,
  createMarketListingSchema,
  patchMarketListingSchema,
  createMarketSignalSchema,
} from '../validation/index.js';
import {
  createSeller,
  updateSeller,
  findSellerByApiKey,
  listSellers,
  getSellerBySlug,
  createListing,
  updateListing,
  listListings,
  listListingsForSeller,
  getListingBySlug,
  createSellerSignal,
  listListingSignals,
  listRecentMarketEvents,
  listMarketEventsForSeller,
  notarizeMarketEvent,
  recordTradeSettlement,
  hbarToTinybarExact,
  tinybarToHbarString,
  type MarketSellerRow,
  type MarketListingWithSeller,
} from '../services/market.js';
import { x402DynamicPayment } from '../middleware/x402.js';
import * as scorecard from '../services/scorecard.js';
import { logger } from '../logger.js';

export const marketRouter = Router();

type AuthedRequest = Request & { marketSeller?: MarketSellerRow };
type ListingRequest = Request & { marketListing?: MarketListingWithSeller };

function priceTinybarFromBody(body: {
  priceHbar?: number;
  priceTinybar?: number | string;
}): bigint {
  if (body.priceTinybar !== undefined) return BigInt(body.priceTinybar);
  return hbarToTinybarExact(Number(body.priceHbar));
}

async function requireSeller(req: AuthedRequest, res: Response): Promise<MarketSellerRow | null> {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : null;
  if (!token) {
    res.status(401).json({ error: 'seller_auth_required' });
    return null;
  }
  const seller = await findSellerByApiKey(token);
  if (!seller) {
    res.status(401).json({ error: 'invalid_seller_api_key' });
    return null;
  }
  req.marketSeller = seller;
  return seller;
}

function isDuplicateError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23505';
}

async function nativePerformanceFor(seller: { slug: string; metadata: Record<string, unknown> }) {
  const domain = seller.metadata?.nativeDomain;
  if (domain !== 'code' && domain !== 'science') {
    return {
      status: 'insufficient_graded_history',
      note: 'This seller does not yet have adjudicated performance in the marketplace.',
    };
  }
  try {
    if (domain === 'code') {
      const data = await scorecard.overall();
      return {
        status: 'available',
        source: 'lenitnes-native-scorecard',
        domain: 'markets',
        total_trades: data.totalTrades,
        hit_ratio: data.hitRatio,
        outcomes_summary: data.outcomesSummary,
        proof_coverage: data.proofCoverage,
        scorecard_url: '/scorecard?domain=markets',
      };
    }
    const data = await scorecard.science(1, 1);
    return {
      status: 'available',
      source: 'lenitnes-native-scorecard',
      domain: 'research',
      total_alerts: data.totalAlerts,
      confirmed_events: data.confirmedEvents,
      precision: data.precision,
      avg_lead_days: data.avgLeadDays,
      max_lead_days: data.maxLeadDays,
      scorecard_url: '/scorecard?domain=research',
    };
  } catch (err) {
    logger.warn({ err, seller: seller.slug }, 'native seller performance unavailable');
    return { status: 'unavailable', source: 'lenitnes-native-scorecard' };
  }
}

// POST /market/sellers — autonomous seller registration. The plaintext
// API key is returned exactly once; only its SHA-256 hash is stored.
marketRouter.post('/sellers', validate(createMarketSellerSchema), async (req, res) => {
  const b = req.body;
  try {
    const created = await createSeller({
      slug: b.slug,
      name: b.name,
      description: b.description,
      payeeAccountId: b.payeeAccountId,
      hcsTopicId: b.hcsTopicId ?? null,
      homepageUrl: b.homepageUrl ?? null,
      metadata: b.metadata,
    });
    await notarizeMarketEvent(created.eventId);
    res
      .status(201)
      .json({ ...created.seller, api_key: created.apiKey, market_event_id: created.eventId });
  } catch (err) {
    if (isDuplicateError(err)) return res.status(409).json({ error: 'seller_slug_already_exists' });
    throw err;
  }
});

// PATCH /market/sellers/:id — seller updates its own settlement/profile
// terms. Payee changes are economically material, so they are notarized
// as market events rather than edited silently.
marketRouter.patch(
  '/sellers/:id',
  validate(patchMarketSellerSchema),
  async (req: AuthedRequest, res) => {
    const seller = await requireSeller(req, res);
    if (!seller) return;
    if (seller.id !== req.params.id)
      return res.status(403).json({ error: 'cannot_update_other_seller' });
    const b = req.body;
    if (Object.values(b).every((v) => v === undefined)) {
      return res.status(400).json({ error: 'no_fields_to_update' });
    }
    const updated = await updateSeller(seller, {
      name: b.name,
      description: b.description,
      payeeAccountId: b.payeeAccountId,
      hcsTopicId: b.hcsTopicId,
      homepageUrl: b.homepageUrl,
      metadata: b.metadata,
    });
    if (updated.eventId) await notarizeMarketEvent(updated.eventId);
    res.json({ ...updated.seller, market_event_id: updated.eventId || null });
  },
);

// GET /market/sellers — public discovery with marketplace facts.
marketRouter.get('/sellers', async (_req, res) => {
  res.json(await listSellers());
});

// GET /market/sellers/:slug — profile, listings, events, reputation.
marketRouter.get('/sellers/:slug', async (req, res) => {
  const seller = await getSellerBySlug(req.params.slug);
  if (!seller) return res.status(404).json({ error: 'not_found' });
  const [listings, events, adjudicated] = await Promise.all([
    listListingsForSeller(seller.id),
    listMarketEventsForSeller(seller.id, 20),
    nativePerformanceFor(seller),
  ]);
  res.json({
    seller,
    listings,
    reputation: {
      marketplace_facts: {
        signal_count: seller.signal_count ?? 0,
        first_signal_at: seller.first_signal_at ?? null,
        last_signal_at: seller.last_signal_at ?? null,
        trade_count: seller.trade_count ?? 0,
        settled_trade_count: seller.settled_trade_count ?? 0,
        volume_tinybar: seller.volume_tinybar ?? '0',
        volume_hbar: seller.volume_hbar ?? '0',
      },
      adjudicated_performance: adjudicated,
    },
    recent_events: events,
  });
});

// POST /market/listings — seller creates a payable listing.
marketRouter.post(
  '/listings',
  validate(createMarketListingSchema),
  async (req: AuthedRequest, res) => {
    const seller = await requireSeller(req, res);
    if (!seller) return;
    const b = req.body;
    try {
      const created = await createListing(seller, {
        slug: b.slug,
        title: b.title,
        description: b.description,
        priceTinybar: priceTinybarFromBody(b),
        outputSchema: b.outputSchema,
        active: b.active,
      });
      await notarizeMarketEvent(created.eventId);
      res.status(201).json({ ...created.listing, market_event_id: created.eventId });
    } catch (err) {
      if (isDuplicateError(err))
        return res.status(409).json({ error: 'listing_slug_already_exists' });
      throw err;
    }
  },
);

// PATCH /market/listings/:id — seller changes terms; the change itself is
// a market event so a buyer can audit what terms existed when.
marketRouter.patch(
  '/listings/:id',
  validate(patchMarketListingSchema),
  async (req: AuthedRequest, res) => {
    const seller = await requireSeller(req, res);
    if (!seller) return;
    const b = req.body;
    const patch = {
      title: b.title,
      description: b.description,
      outputSchema: b.outputSchema,
      active: b.active,
      ...(b.priceHbar !== undefined || b.priceTinybar !== undefined
        ? { priceTinybar: priceTinybarFromBody(b) }
        : {}),
    };
    const updated = await updateListing(seller, req.params.id, patch);
    if (!updated) return res.status(404).json({ error: 'not_found' });
    await notarizeMarketEvent(updated.eventId);
    res.json({ ...updated.listing, market_event_id: updated.eventId });
  },
);

// GET /market/listings — public discovery. Active listings by default.
marketRouter.get('/listings', async (req, res) => {
  const includeInactive = req.query.includeInactive === 'true';
  res.json(await listListings({ includeInactive }));
});

// POST /market/signals — seller publishes marketplace-hosted intelligence.
marketRouter.post(
  '/signals',
  validate(createMarketSignalSchema),
  async (req: AuthedRequest, res) => {
    const seller = await requireSeller(req, res);
    if (!seller) return;
    const b = req.body;
    const created = await createSellerSignal(seller, {
      listingId: b.listingId,
      listingSlug: b.listingSlug,
      title: b.title,
      summary: b.summary ?? null,
      payload: b.payload,
      detectedAt: b.detectedAt ?? null,
    });
    if (!created) return res.status(404).json({ error: 'listing_not_found' });
    await notarizeMarketEvent(created.eventId);
    res.status(201).json({ ...created.signal, market_event_id: created.eventId });
  },
);

// GET /market/events — public market audit trail.
marketRouter.get('/events', async (req, res) => {
  const limit = Math.min(Number(req.query.limit ?? 50), 200);
  res.json(await listRecentMarketEvents(limit));
});

async function resolveListingPrice(req: Request) {
  const listing = await getListingBySlug(req.params.slug);
  if (!listing || !listing.active) return null;
  (req as ListingRequest).marketListing = listing;
  return {
    resource: `/market/listings/${listing.slug}/feed`,
    description: listing.description || listing.title,
    mimeType: listing.mime_type,
    priceHbar: Number(tinybarToHbarString(listing.price_tinybar)),
    amountTinybar: listing.price_tinybar,
    payTo: listing.seller_payee_account_id,
    outputSchema: listing.output_schema,
  };
}

// GET /market/listings/:slug/feed — paid seller-specific intelligence feed.
marketRouter.get(
  '/listings/:slug/feed',
  x402DynamicPayment(resolveListingPrice, async ({ req, settlement, requirements }) => {
    const listing = (req as ListingRequest).marketListing;
    if (!listing) return;
    await recordTradeSettlement({
      paymentReference: String(requirements.extra?.paymentReference ?? ''),
      sellerId: listing.seller_id,
      listingId: listing.id,
      sellerSlug: listing.seller_slug ?? '',
      listingSlug: listing.slug,
      payer: settlement.payer ?? '',
      payee: requirements.payTo,
      amountTinybar: requirements.amount,
      hederaTxId: settlement.transaction,
      paymentHcsTxId: (settlement.extra?.hcsTxId as string | undefined) ?? null,
    });
  }),
  async (req: Request, res: Response) => {
    const listing =
      (req as ListingRequest).marketListing ?? (await getListingBySlug(req.params.slug));
    if (!listing || !listing.active) return res.status(404).json({ error: 'not_found' });
    const limit = Math.min(Number(req.query.limit ?? 20), 100);
    const signals = await listListingSignals(listing.id, limit);
    res.json({
      listing,
      signals,
      settlement: req.x402
        ? {
            transaction: req.x402.settlement.transaction,
            payer: req.x402.settlement.payer,
            amount_tinybar: req.x402.settlement.amount,
            hcs_tx_id: req.x402.settlement.extra?.hcsTxId ?? null,
          }
        : null,
    });
  },
);
