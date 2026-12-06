import { Router, type Request, type Response } from 'express';
import { validate } from '../middleware/validate.js';
import {
  createMarketSellerSchema,
  patchMarketSellerSchema,
  createMarketListingSchema,
  patchMarketListingSchema,
  createMarketSignalSchema,
  enableListingAccessSchema,
  createMarketChallengeSchema,
  recordChallengePositionSchema,
  claimChallengePositionSchema,
  buyerManifestSchema,
  indexChallengeMarketSchema,
  chainResolutionSchema,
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
  recordMarketEvent,
  getMarketLedger,
  hbarToTinybarExact,
  tinybarToHbarString,
  type MarketSellerRow,
  type MarketListingWithSeller,
} from '../services/market.js';
import { x402DynamicPayment } from '../middleware/x402.js';
import * as scorecard from '../services/scorecard.js';
import { logger } from '../logger.js';
import {
  ensureAccessCollection,
  issueAccessGrant,
  verifyAccess,
  isAccessConfigured,
  getGrantByReference,
} from '../services/market-access.js';
import {
  createChallenge,
  listChallenges,
  getChallenge,
  recordPosition,
  markPositionClaimed,
  readMarketState,
  indexChallengeCreateTransaction,
  recordChainResolution,
} from '../services/market-challenges.js';
import {
  contractTransferAmount,
  verifySuccessfulContractTransaction,
  waitForHederaTransaction,
} from '../services/hedera-mirror.js';
import { query } from '../db/pool.js';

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
        challenge_count: seller.challenge_count ?? 0,
        resolved_challenge_count: seller.resolved_challenge_count ?? 0,
        challenge_correct_count: seller.challenge_correct_count ?? 0,
        challenge_failed_count: seller.challenge_failed_count ?? 0,
        challenge_accuracy: seller.challenge_accuracy ?? null,
        last_challenge_resolved_at: seller.last_challenge_resolved_at ?? null,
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

// GET /market/ledger — public P&L / treasury evidence (read-only).
// Internal vs external revenue is labeled, never implied.
marketRouter.get('/ledger', async (_req, res) => {
  res.json(await getMarketLedger());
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
    const paymentReference = String(requirements.extra?.paymentReference ?? '');
    await recordTradeSettlement({
      paymentReference,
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
    void import('../services/notify.js')
      .then((n) =>
        n.broadcastMarketTrade({
          sellerSlug: listing.seller_slug ?? '',
          listingSlug: listing.slug,
          listingTitle: listing.title,
          payer: settlement.payer ?? '',
          amountHbar: tinybarToHbarString(requirements.amount),
          hederaTxId: settlement.transaction,
          hcsTxId: (settlement.extra?.hcsTxId as string | undefined) ?? null,
        }),
      )
      .catch(() => undefined);
    // In-window: post-settlement HTS access issuance (best-effort, retryable, never silent).
    try {
      const accessSeconds = Number(
        (listing as { access_duration_seconds?: number }).access_duration_seconds ?? 0,
      );
      const tokenId = (listing as { access_token_id?: string | null }).access_token_id;
      if (accessSeconds > 0 && tokenId && isAccessConfigured() && paymentReference) {
        const grant = await issueAccessGrant({
          listingId: listing.id,
          paymentReference,
          buyerAccountId: settlement.payer ?? '',
          accessDurationSeconds: accessSeconds,
          tokenId,
        });
        await recordMarketEvent({
          eventType: 'access_granted',
          sellerId: listing.seller_id,
          listingId: listing.id,
          paymentReference,
          payload: {
            listing_slug: listing.slug,
            token_id: tokenId,
            serial_number: grant.serial,
            buyer: settlement.payer ?? '',
            mint_tx_id: grant.mintTxId,
            transfer_tx_id: grant.transferTxId,
          },
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.warn({ err, paymentReference }, 'post-settlement access issuance failed');
      try {
        await recordMarketEvent({
          eventType: 'access_grant_failed',
          sellerId: listing!.seller_id,
          listingId: listing!.id,
          paymentReference,
          payload: { listing_slug: listing!.slug, error: message.slice(0, 300) },
        });
      } catch {
        // Event insert itself failed; the grant row already carries the error.
      }
    }
  }),
  async (req: Request, res: Response) => {
    const listing =
      (req as ListingRequest).marketListing ?? (await getListingBySlug(req.params.slug));
    if (!listing || !listing.active) return res.status(404).json({ error: 'not_found' });
    const limit = Math.min(Number(req.query.limit ?? 20), 100);
    const signals = await listListingSignals(listing.id, limit);
    const paymentRef = String(
      (req.x402?.requirements.extra as { paymentReference?: string } | undefined)
        ?.paymentReference ?? '',
    );
    const grant = paymentRef ? await getGrantByReference(paymentRef).catch(() => null) : null;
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
      access_grant: grant
        ? {
            token_id: grant.token_id,
            serial_number: grant.serial_number ? Number(grant.serial_number) : null,
            status: grant.status,
            valid_until: grant.valid_until,
            mint_tx_id: grant.mint_tx_id,
            transfer_tx_id: grant.transfer_tx_id,
          }
        : null,
    });
  },
);

// POST /market/listings/:id/access — seller enables HTS access passes.
// Creates one NFT collection for the listing (operator keys, disclosed).
marketRouter.post(
  '/listings/:id/access',
  validate(enableListingAccessSchema),
  async (req: AuthedRequest, res) => {
    if (!isAccessConfigured())
      return res.status(503).json({ error: 'market_access_not_configured' });
    const seller = await requireSeller(req, res);
    if (!seller) return;
    const { rows } = await query<{ id: string; seller_id: string }>(
      `SELECT id, seller_id FROM market_listings WHERE id = $1`,
      [req.params.id],
    );
    const listing = rows[0];
    if (!listing || listing.seller_id !== seller.id)
      return res.status(404).json({ error: 'not_found' });
    await query(
      `UPDATE market_listings SET access_duration_seconds = $2, updated_at = now() WHERE id = $1`,
      [req.params.id, req.body.accessDurationSeconds],
    );
    try {
      const ensured = await ensureAccessCollection(req.params.id);
      const eventId = await recordMarketEvent({
        eventType: 'access_token_created',
        sellerId: seller.id,
        listingId: req.params.id,
        payload: {
          token_id: ensured.tokenId,
          created: ensured.created,
          create_tx_id: ensured.txId,
          access_duration_seconds: req.body.accessDurationSeconds,
          key_model: 'operator_custodied_demo',
        },
      });
      res.status(201).json({
        token_id: ensured.tokenId,
        created: ensured.created,
        create_tx_id: ensured.txId,
        market_event_id: eventId,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.warn({ err, listingId: req.params.id }, 'access collection creation failed');
      res.status(502).json({ error: 'access_collection_failed', reason: message.slice(0, 200) });
    }
  },
);

// GET /market/listings/:slug/access-feed — NFT-gated reuse without a new payment.
marketRouter.get('/listings/:slug/access-feed', async (req: Request, res: Response) => {
  const listing = await getListingBySlug(req.params.slug);
  if (!listing || !listing.active) return res.status(404).json({ error: 'not_found' });
  const accountId = String(req.query.accountId ?? '');
  const serial = Number(req.query.serial ?? NaN);
  if (!/^0\.0\.\d+$/.test(accountId) || !Number.isInteger(serial) || serial <= 0) {
    return res.status(400).json({ error: 'accountId_and_serial_required' });
  }
  const check = await verifyAccess({ listingId: listing.id, accountId, serial });
  if (!check.ok) {
    const status = check.reason === 'mirror_unavailable' ? 503 : 403;
    return res.status(status).json({ error: 'access_denied', reason: check.reason });
  }
  const limit = Math.min(Number(req.query.limit ?? 20), 100);
  const signals = await listListingSignals(listing.id, limit);
  res.json({
    listing,
    signals,
    access: { account_id: accountId, serial_number: serial, grant_id: check.grantId },
  });
});

// POST /market/manifests — record an autonomous buyer purchase manifest (HCS-anchored).
// Public, but not arbitrary: the manifest must match a settled x402 payment
// before the API spends an HCS write anchoring it.
marketRouter.post('/manifests', validate(buyerManifestSchema), async (req, res) => {
  const manifest = req.body.manifest as Record<string, unknown>;
  const paymentReference = String(manifest.x402_payment_reference ?? '');
  const buyer = String(manifest.buyer_account_id ?? '');
  const listingSlug = String(manifest.listing_slug ?? '');
  const transferTxId = String(manifest.hbar_transfer_tx_id ?? '');
  const { rows: payments } = await query<{
    payer: string;
    hedera_tx_id: string;
    resource: string;
    seller_id: string | null;
    listing_id: string | null;
    settlement_status: string;
  }>(
    `SELECT payer, hedera_tx_id, resource, seller_id, listing_id, settlement_status
       FROM x402_payments WHERE payment_reference = $1`,
    [paymentReference],
  );
  const payment = payments[0];
  if (!payment || payment.settlement_status !== 'settled') {
    return res.status(400).json({ error: 'manifest_payment_not_settled' });
  }
  if (payment.payer !== buyer) return res.status(400).json({ error: 'manifest_payer_mismatch' });
  if (payment.hedera_tx_id !== transferTxId) {
    return res.status(400).json({ error: 'manifest_transfer_mismatch' });
  }
  if (payment.resource !== `/market/listings/${listingSlug}/feed`) {
    return res.status(400).json({ error: 'manifest_resource_mismatch' });
  }
  if (
    typeof manifest.seller_id === 'string' &&
    payment.seller_id &&
    manifest.seller_id !== payment.seller_id
  ) {
    return res.status(400).json({ error: 'manifest_seller_mismatch' });
  }
  if (
    typeof manifest.listing_id === 'string' &&
    payment.listing_id &&
    manifest.listing_id !== payment.listing_id
  ) {
    return res.status(400).json({ error: 'manifest_listing_mismatch' });
  }

  const eventId = await recordMarketEvent({
    eventType: 'buyer_manifest',
    sellerId: payment.seller_id,
    listingId: payment.listing_id,
    paymentReference,
    payload: {
      manifest_version: manifest.manifest_version ?? 1,
      buyer,
      seller_slug: manifest.seller_slug ?? null,
      listing_slug: listingSlug,
      decision_inputs_hash: manifest.decision_inputs_hash ?? null,
      score_components: manifest.score_components ?? null,
      selection_rationale: manifest.selection_rationale ?? null,
      rejected_alternatives: manifest.rejected_alternatives ?? null,
      llm_decision: manifest.llm_decision ?? null,
      hbar_transfer_tx_id: transferTxId,
      hcs_receipt_tx_id: manifest.hcs_receipt_tx_id ?? null,
      access_token_id: manifest.access_token_id ?? null,
      access_serial: manifest.access_serial ?? null,
      access_ownership_verified: manifest.access_ownership_verified ?? null,
      access_reuse_verified: manifest.access_reuse_verified ?? null,
      payment_verification: 'x402_ledger_verified',
    },
  });
  res.status(201).json({ market_event_id: eventId });
});

// POST /market/challenges — seller creates a challengeable claim market.
marketRouter.post(
  '/challenges',
  validate(createMarketChallengeSchema),
  async (req: AuthedRequest, res) => {
    const seller = await requireSeller(req, res);
    if (!seller) return;
    const b = req.body;
    const { rows } = await query<{ id: string; seller_id: string; listing_id: string }>(
      `SELECT s.id, s.seller_id, s.listing_id FROM market_seller_signals s WHERE s.id = $1`,
      [b.sellerSignalId],
    );
    const signal = rows[0];
    if (!signal || signal.seller_id !== seller.id)
      return res.status(404).json({ error: 'signal_not_found' });
    const payload = (b.resolutionCriteria ?? {}) as Record<string, unknown>;
    if (payload.challengeable !== true)
      return res.status(400).json({ error: 'signal_not_challengeable' });
    try {
      const { challenge, eventId } = await createChallenge({
        sellerId: seller.id,
        listingId: signal.listing_id,
        sellerSignalId: signal.id,
        statement: b.statement,
        resolutionCriteria: payload,
        closeTime: b.closeTime,
        resolutionDeadline: b.resolutionDeadline,
      });
      res.status(201).json({ ...challenge, market_event_id: eventId });
      void import('../services/notify.js')
        .then((n) =>
          n.broadcastChallengeCreated({
            challengeId: challenge.id,
            statement: challenge.statement,
            claimHash: challenge.claim_hash,
            closeTime: String((challenge as { close_time?: unknown }).close_time ?? b.closeTime),
            contractId: challenge.contract_id,
            sellerSlug: seller.slug,
          }),
        )
        .catch(() => undefined);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (message === 'bad_window') return res.status(400).json({ error: 'bad_window' });
      // Idempotent retry: same canonical claim already indexed → return it.
      if (message.includes('market_challenges_claim_hash_key')) {
        const { rows } = await query(`SELECT * FROM market_challenges WHERE claim_hash = $1`, [
          (await import('../services/market-challenges.js')).canonicalClaimHash(payload),
        ]);
        if (rows[0]) return res.status(200).json({ ...rows[0], duplicate: true });
      }
      throw err;
    }
  },
);

// POST /market/challenges/:id/index-chain — attach the createMarket transaction.
// Chain state must already prove the market exists; the transaction itself is
// mirror-verified as a successful contract call paid by the claimed creator.
marketRouter.post(
  '/challenges/:id/index-chain',
  validate(indexChallengeMarketSchema),
  async (req: Request, res: Response) => {
    try {
      const result = await indexChallengeCreateTransaction({
        challengeId: req.params.id,
        createTxId: req.body.createTxId,
        creatorAccountId: req.body.creatorAccountId,
      });
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const known = [
        'challenge_not_found',
        'chain_market_not_found',
        'chain_index_unconfigured',
        'transaction_not_indexed',
        'transaction_not_successful',
        'transaction_not_contract_call',
        'transaction_contract_mismatch',
        'transaction_payer_mismatch',
      ];
      if (known.includes(message)) return res.status(400).json({ error: message });
      throw err;
    }
  },
);

// POST /market/challenges/:id/resolution — index a resolution after reading
// the contract outcome/evidence hash and mirror-verifying the resolver tx.
marketRouter.post(
  '/challenges/:id/resolution',
  validate(chainResolutionSchema),
  async (req: Request, res: Response) => {
    try {
      const result = await recordChainResolution({
        challengeId: req.params.id,
        resolveTxId: req.body.resolveTxId,
        resolverAccountId: req.body.resolverAccountId,
        evidence: req.body.evidence ?? null,
      });
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const known = [
        'challenge_not_found',
        'chain_market_not_found',
        'chain_market_unresolved',
        'chain_index_unconfigured',
        'transaction_not_indexed',
        'transaction_not_successful',
        'transaction_not_contract_call',
        'transaction_contract_mismatch',
        'transaction_payer_mismatch',
      ];
      if (known.includes(message)) return res.status(400).json({ error: message });
      throw err;
    }
  },
);

// GET /market/challenges — discovery; GET /market/challenges/:id — detail + chain state.
marketRouter.get('/challenges', async (req, res) => {
  const status = typeof req.query.status === 'string' ? req.query.status : undefined;
  res.json(await listChallenges(status));
});

marketRouter.get('/challenges/:id', async (req, res) => {
  const challenge = await getChallenge(req.params.id);
  if (!challenge) return res.status(404).json({ error: 'not_found' });
  let chain = null;
  try {
    chain = await readMarketState(challenge.claim_hash);
  } catch (err) {
    logger.warn({ err, challengeId: challenge.id }, 'challenge chain read failed');
  }
  const { rows: positions } = await query(
    `SELECT * FROM market_challenge_positions WHERE challenge_id = $1 ORDER BY created_at DESC`,
    [req.params.id],
  );
  res.json({
    challenge,
    chain,
    positions,
    chain_note: chain ? 'contract_is_truth_for_pools' : 'chain_unreadable_db_is_index_only',
  });
});

// POST /market/challenges/:id/positions — record an agent-submitted stake tx.
marketRouter.post(
  '/challenges/:id/positions',
  validate(recordChallengePositionSchema),
  async (req: Request, res: Response) => {
    const b = req.body;
    try {
      const { position, eventId } = await recordPosition({
        challengeId: req.params.id,
        participantAccountId: b.participantAccountId,
        participantEvmAddress: b.participantEvmAddress ?? null,
        side: b.side,
        amountTinybar: BigInt(b.amountTinybar),
        stakeTxId: b.stakeTxId,
        decision: b.decision ?? null,
      });
      res.status(201).json({ ...position, market_event_id: eventId });
      void (async () => {
        try {
          const n = await import('../services/notify.js');
          const ch = await getChallenge(req.params.id).catch(() => null);
          await n.broadcastChallengeStake({
            challengeId: req.params.id,
            statement: ch?.statement ?? null,
            side: b.side,
            amountHbar: tinybarToHbarString(String(b.amountTinybar)),
            participant: b.participantAccountId,
            stakeTxId: b.stakeTxId,
          });
        } catch {
          // Best-effort only.
        }
      })();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const known = [
        'challenge_not_found',
        'challenge_not_open',
        'staking_closed',
        'stake_below_minimum',
        'duplicate_position',
      ];
      if (known.includes(message)) return res.status(400).json({ error: message });
      throw err;
    }
  },
);

// POST /market/challenges/:id/positions/:positionId/claim — index a mirror-verified claim tx.
marketRouter.post(
  '/challenges/:id/positions/:positionId/claim',
  validate(claimChallengePositionSchema),
  async (req: Request, res: Response) => {
    const { rows } = await query<{
      id: string;
      challenge_id: string;
      participant_account_id: string;
      side: string;
      status: string;
    }>(
      `SELECT id, challenge_id, participant_account_id, side, status
         FROM market_challenge_positions WHERE id = $1`,
      [req.params.positionId],
    );
    const position = rows[0];
    if (!position || position.challenge_id !== req.params.id) {
      return res.status(404).json({ error: 'not_found' });
    }
    if (position.status === 'claimed' || position.status === 'refunded') {
      return res.status(409).json({ error: 'position_already_claimed' });
    }

    const status = req.body.status ?? 'claimed';
    let payoutAmount =
      req.body.payoutAmountTinybar !== undefined ? String(req.body.payoutAmountTinybar) : null;
    const payoutTxId = req.body.payoutTxId ?? null;

    if (status !== 'failed') {
      if (!payoutTxId) return res.status(400).json({ error: 'payout_tx_required' });
      const challenge = await getChallenge(req.params.id);
      const contractId = challenge?.contract_id;
      if (!contractId) return res.status(400).json({ error: 'chain_index_unconfigured' });
      const mirrorTx = await waitForHederaTransaction(payoutTxId);
      const verifyError = verifySuccessfulContractTransaction({
        tx: mirrorTx,
        txId: payoutTxId,
        contractId,
        participantAccountId: position.participant_account_id,
      });
      if (verifyError) return res.status(400).json({ error: verifyError });
      const contractFlow = contractTransferAmount(mirrorTx!, contractId);
      if (contractFlow >= 0) return res.status(400).json({ error: 'payout_transfer_not_found' });
      const derivedPayout = BigInt(-contractFlow).toString();
      if (payoutAmount && payoutAmount !== derivedPayout) {
        return res.status(400).json({
          error: 'payout_amount_mismatch',
          mirror_payout_tinybar: derivedPayout,
        });
      }
      payoutAmount = derivedPayout;
    }

    await markPositionClaimed({
      positionId: req.params.positionId,
      payoutAmountTinybar: payoutAmount,
      payoutTxId,
      status,
    });

    let marketEventId: string | null = null;
    if (status !== 'failed') {
      try {
        const challenge = await getChallenge(req.params.id);
        marketEventId = await recordMarketEvent({
          eventType: 'challenge_payout_claimed',
          sellerId: challenge?.seller_id ?? null,
          listingId: challenge?.listing_id ?? null,
          sellerSignalId: challenge?.seller_signal_id ?? null,
          payload: {
            challenge_id: req.params.id,
            position_id: req.params.positionId,
            participant: position.participant_account_id,
            side: position.side,
            payout_amount_tinybar: payoutAmount,
            payout_tx_id: payoutTxId,
            status,
            verification: 'mirror_transaction_verified_contract_transfer',
          },
        });
      } catch (err) {
        logger.warn({ err, positionId: req.params.positionId }, 'payout event record failed');
      }
    }

    res.json({ ok: true, payout_amount_tinybar: payoutAmount, market_event_id: marketEventId });
    void (async () => {
      try {
        const n = await import('../services/notify.js');
        if (status !== 'claimed') return;
        await n.broadcastChallengePayout({
          challengeId: req.params.id,
          participant: position.participant_account_id,
          side: position.side,
          payoutHbar: payoutAmount ? tinybarToHbarString(payoutAmount) : '0',
          payoutTxId,
        });
      } catch {
        // Best-effort only.
      }
    })();
  },
);
