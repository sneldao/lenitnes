-- 014_agentic_market.sql
-- Agentic Markets thin slice: seller registry, payable listings,
-- marketplace-hosted seller signals, and HCS-auditable market events.
-- Additive and idempotent.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- The x402 ledger originally lives in migration 007. Recreate it here
-- with IF NOT EXISTS so this migration is safe on databases where the
-- earlier manual migration was skipped; existing tables are untouched.
CREATE TABLE IF NOT EXISTS x402_payments (
  id                   TEXT PRIMARY KEY,
  payment_reference    TEXT NOT NULL UNIQUE,
  resource             TEXT NOT NULL,
  scheme               TEXT NOT NULL DEFAULT 'exact-hedera',
  network              TEXT NOT NULL DEFAULT 'hedera:testnet',
  asset                TEXT NOT NULL DEFAULT 'HBAR',
  amount_tinybar       BIGINT NOT NULL,
  payer                TEXT NOT NULL,
  payee                TEXT NOT NULL,
  hedera_tx_id         TEXT NOT NULL,
  hcs_tx_id            TEXT,
  hashscan_url         TEXT NOT NULL,
  hcs_hashscan_url     TEXT,
  settlement_status    TEXT NOT NULL DEFAULT 'settled',
  error_reason         TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS market_sellers (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug              TEXT NOT NULL UNIQUE,
  name              TEXT NOT NULL,
  description       TEXT NOT NULL DEFAULT '',
  payee_account_id  TEXT NOT NULL,
  api_key_hash      TEXT NOT NULL UNIQUE,
  hcs_topic_id      TEXT,
  homepage_url      TEXT,
  metadata          JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS market_listings (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id      UUID NOT NULL REFERENCES market_sellers(id) ON DELETE CASCADE,
  slug           TEXT NOT NULL UNIQUE,
  title          TEXT NOT NULL,
  description    TEXT NOT NULL DEFAULT '',
  -- Exact atomic price: 1 HBAR = 100,000,000 tinybar. Avoids float rounding
  -- at the payment boundary.
  price_tinybar  BIGINT NOT NULL CHECK (price_tinybar > 0),
  asset          TEXT NOT NULL DEFAULT 'HBAR' CHECK (asset = 'HBAR'),
  mime_type      TEXT NOT NULL DEFAULT 'application/json',
  output_schema  JSONB NOT NULL DEFAULT '{}'::jsonb,
  active         BOOLEAN NOT NULL DEFAULT true,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS market_seller_signals (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id      UUID NOT NULL REFERENCES market_sellers(id) ON DELETE CASCADE,
  listing_id     UUID NOT NULL REFERENCES market_listings(id) ON DELETE CASCADE,
  title          TEXT NOT NULL,
  summary        TEXT,
  payload        JSONB NOT NULL DEFAULT '{}'::jsonb,
  detected_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  hcs_tx_id      TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS market_events (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type         TEXT NOT NULL CHECK (event_type IN
                       ('seller_registered', 'listing_created', 'terms_changed',
                        'signal_published', 'trade_settled')),
  seller_id          UUID REFERENCES market_sellers(id) ON DELETE SET NULL,
  listing_id         UUID REFERENCES market_listings(id) ON DELETE SET NULL,
  seller_signal_id   UUID REFERENCES market_seller_signals(id) ON DELETE SET NULL,
  payment_reference  TEXT,
  hcs_status         TEXT NOT NULL DEFAULT 'pending'
                       CHECK (hcs_status IN ('pending', 'anchored', 'failed', 'skipped')),
  hcs_tx_id          TEXT,
  hcs_error          TEXT,
  payload            JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  notarized_at       TIMESTAMPTZ
);

ALTER TABLE x402_payments
  ADD COLUMN IF NOT EXISTS seller_id UUID REFERENCES market_sellers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS listing_id UUID REFERENCES market_listings(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_market_sellers_created ON market_sellers(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_market_listings_seller ON market_listings(seller_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_market_listings_active ON market_listings(active, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_market_seller_signals_seller ON market_seller_signals(seller_id, detected_at DESC);
CREATE INDEX IF NOT EXISTS idx_market_seller_signals_listing ON market_seller_signals(listing_id, detected_at DESC);
CREATE INDEX IF NOT EXISTS idx_market_events_type ON market_events(event_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_market_events_seller ON market_events(seller_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_market_events_payment ON market_events(payment_reference) WHERE payment_reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_x402_payments_created_at ON x402_payments(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_x402_payments_payer ON x402_payments(payer);
CREATE INDEX IF NOT EXISTS idx_x402_payments_seller ON x402_payments(seller_id) WHERE seller_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_x402_payments_listing ON x402_payments(listing_id) WHERE listing_id IS NOT NULL;
