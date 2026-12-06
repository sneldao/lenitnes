// ─────────────────────────────────────────────────────────────
// Env-var schema — validated at boot. Day 13.
// Surfaces ALL missing / malformed vars at startup instead of
// failing one at a time as the first config consumer touches
// each field. Uses zod (already a dependency of the api).
// ─────────────────────────────────────────────────────────────

import { z } from 'zod';

// Min 32 chars (matches the .env.example contract:
// 'JWT_SECRET, ENCRYPTION_KEY, WEBHOOK_SECRET (32-byte hex each)').
// The api treats these as opaque strings; the 32-char floor is
// the HS256 / AES-256 minimum and is enough to catch the common
// 'copied the wrong value from .env.example' mistake.
const secret32 = z.string().min(32, 'must be at least 32 characters');

// "0x" + 40 hex chars for an EVM address. Empty string is allowed
// (signals "not configured yet") so partially-bootstrapped envs
// (compose file before forge deploy) don't fail validation.
const evmAddress = z.string().refine((v) => v === '' || /^0x[0-9a-fA-F]{40}$/.test(v), {
  message: 'must be empty or 0x-prefixed 40-hex-char EVM address',
});

const chainEnum = z.enum(['hedera', 'arbitrum', 'robinhood', 'bnb']);
const treasuryModeEnum = z.enum(['paper', 'live']);
const proofModeEnum = z.enum(['hedera', 'none']);

// Integer-from-string helper. z.coerce.number() accepts floats;
// port numbers, chain IDs, and thresholds must be ints.
const intFromString = (min = 0, max = Number.MAX_SAFE_INTEGER) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined ? undefined : Number(v)))
    .pipe(z.number().int().min(min).max(max));

// Float-from-string helper for $ amounts.
const floatFromString = (min = 0) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined ? undefined : Number(v)))
    .pipe(z.number().min(min));

export const envSchema = z
  .object({
    // ── App ──
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    API_PORT: intFromString(1, 65535).default(4000),
    WEB_ORIGIN: z.string().url().default('http://localhost:3000'),

    // ── Required secrets ──
    JWT_SECRET: secret32,
    ENCRYPTION_KEY: secret32,
    WEBHOOK_SECRET: z.string().min(1, 'must not be empty'),

    // ── Database ──
    DATABASE_URL: z.string().optional(),
    POSTGRES_USER: z.string().optional(),
    POSTGRES_PASSWORD: z.string().optional(),
    POSTGRES_HOST: z.string().optional(),
    POSTGRES_PORT: z.string().optional(),
    POSTGRES_DB: z.string().optional(),

    // ── Redis ──
    REDIS_URL: z.string().optional(),
    REDIS_HOST: z.string().optional(),
    REDIS_PORT: z.string().optional(),
    REDIS_CACHE_PUPSUB: z
      .string()
      .optional()
      .transform((v) => v === 'true'),

    // ── Agent ──
    MOCK_AGENT: z
      .string()
      .optional()
      .transform((v) => v === '1'),
    // Agent LLM providers (OpenAI-compatible Qwen3.8 endpoints).
    // Primary: free HF Inference Endpoint (keyless, ~30 req/min).
    // Fallback: TokenRouter free tier (keyed; ~1 req/min, outage cover).
    HF_QWEN_BASE_URL: z
      .string()
      .url()
      .default('https://g9hnto0u7lvbu837.us-east-2.aws.endpoints.huggingface.cloud/v1'),
    HF_QWEN_MODEL: z.string().default('Qwen/Qwen3.8-27B'),
    TOKENROUTER_API_KEY: z.string().optional().default(''),
    TOKENROUTER_BASE_URL: z.string().url().default('https://api.tokenrouter.com/v1'),
    TOKENROUTER_MODEL: z.string().default('qwen/qwen3.8-max-free'),
    AGENT_PROVIDER: z.string().optional().default('hf'),
    AGENT_INPUT_COST_PER_1M_USD: floatFromString().default(0.15),
    AGENT_OUTPUT_COST_PER_1M_USD: floatFromString().default(0.6),
    // Raised from 70 → 80 on 2026-06-26 after the first conviction
    // cohort (5 trades, 0% win rate, avg t1h −0.5%). Higher floor =
    // fewer trades but each one carries more agent confidence.
    // Re-evaluate after a 4-week paper-trade run shows what the
    // calibration curve looks like.
    CONVICTION_THRESHOLD: intFromString(0, 100).default(70),
    DAILY_AGENT_BUDGET_USD: floatFromString().default(20),
    // Minimum age in minutes for a commit to be considered. Many
    // signals fire on commits that are already priced in within
    // 30-60 minutes; a settling window filters those out.
    MIN_COMMIT_AGE_MINUTES: intFromString(0, 24 * 60).default(30),

    // ── Admin ──
    ADMIN_API_KEY: z.string().optional().default(''),

    // ── Treasury ──
    TREASURY_PRIVATE_KEY: z.string().optional().default(''),
    TREASURY_DEFAULT_CHAIN: chainEnum.default('arbitrum'),
    TREASURY_MODE: treasuryModeEnum.default('paper'),
    TREASURY_DEFAULT_AMOUNT: z.string().default('0.01'),
    TREASURY_SLIPPAGE_BPS: intFromString(0, 10_000).default(50),
    TREASURY_DEFAULT_TOKEN_IN: z.string().default('0xUSDC_PLACEHOLDER'),
    GAS_WARNING_THRESHOLD: z.string().default('0.02'),
    // Master kill switch. TREASURY_MODE=live alone is NOT enough —
    // the operator must also flip this to true. Lets us deploy
    // safety code first and turn on live trading only when the
    // safety story is fully verified.
    TRADING_ENABLED: z
      .string()
      .optional()
      .transform((v) => v === 'true'),
    MAX_CONCURRENT_POSITIONS: intFromString(1, 1_000).default(5),
    MAX_PER_ASSET_POSITIONS: intFromString(1, 100).default(1),
    // TP/SL defaults applied at open. Conviction-adjusted at the
    // call site (see treasury/risk.ts:computeTpSlLevels).
    POSITION_TAKE_PROFIT_BPS: intFromString(0, 10_000).default(1500),
    POSITION_STOP_LOSS_BPS: intFromString(0, 10_000).default(700),

    // ── Notification / webhook ──
    TELEGRAM_BOT_TOKEN: z.string().optional().default(''),
    TELEGRAM_PUBLIC_CHANNEL_ID: z.string().optional().default(''),
    TELEGRAM_OPERATOR_CHAT_ID: z.string().optional().default(''),
    SMTP_URL: z.string().optional().default(''),

    // ── Hedera (legacy surface; kept for parity with the pre-pivot
    //    schema even though the live trade loop no longer hits HCS
    //    for the BNB-Hack window) ──
    HEDERA_NETWORK: z.string().default('testnet'),
    HEDERA_OPERATOR_ID: z.string().optional().default(''),
    HEDERA_OPERATOR_KEY: z.string().optional().default(''),
    HEDERA_TREASURY_ID: z.string().optional().default(''),
    HEDERA_HCS_TOPIC_ID: z.string().optional().default(''),
    // Algorithm for HEDERA_OPERATOR_KEY. 'ecdsa' (secp256k1) or 'ed25519'.
    // Default 'ecdsa' matches the production operator account
    // (0.0.9137770 on testnet, ECDSA_SECP256K1). The Hedera SDK's
    // fromString auto-detect gets this wrong for 32-byte raw keys
    // (treats the 0x prefix as a DER signal), so we parse explicitly.
    HEDERA_OPERATOR_KEY_TYPE: z.enum(['ecdsa', 'ed25519']).default('ecdsa'),
    PROOF_MODE: proofModeEnum.default('hedera'),

    // ── Detection integrations ──
    TINYFISH_API_KEY: z.string().optional().default(''),
    // Master switch for the paid TinyFish APIs (Fetch + Agent). Default
    // OFF: credit spend there ran away (both rate-limit loops and a
    // zero-credit dead fallback), and the github-direct path replaced it
    // for every repo monitor. Re-enable only together with a sane
    // API_BUDGET_TINYFISH_PER_DAY > 0.
    TINYFISH_ENABLED: z
      .string()
      .optional()
      .transform((v) => v === 'true'),
    GITHUB_TOKEN: z.string().optional().default(''),

    // ── Upstream API spend guard (Redis-shared, per UTC day) ──
    // Fail-closed: once a budget is spent, provider calls throw
    // SpendGuardError before any HTTP request fires. 0 = disabled.
    API_BUDGET_COINGECKO_PER_DAY: intFromString(0, 1_000_000).default(300),
    API_BUDGET_CMC_PER_DAY: intFromString(0, 1_000_000).default(400),
    API_BUDGET_TINYFISH_PER_DAY: intFromString(0, 100_000).default(0),
    // Spot price hub: one batched CMC quotes call per cycle replaces
    // per-asset CoinGecko range calls for "price right now" lookups.
    SPOT_PRICE_REFRESH_SECONDS: intFromString(60, 3600).default(600),
    // A getPriceAt(asset, ts) within this many seconds of "now" is
    // served by the spot hub instead of a fresh CoinGecko range call.
    PRICE_FRESH_SLOP_SECONDS: intFromString(60, 7200).default(720),
    // Fallback chain for historical price series (intraday:
    // hyperliquid→kraken→defillama; long spans: defillama→kraken;
    // then coingecko). Off = strict coingecko (debug only).
    PRICE_FALLBACKS_ENABLED: z
      .string()
      .optional()
      .transform((v) => v === undefined || v === 'true'),

    // ── ML detector (AutoScientist Part 2) ──
    ML_ENABLED: z
      .string()
      .optional()
      .transform((v) => v === 'true'),
    ML_MODEL_URL: z.string().url().default('http://localhost:8000'),
    ML_TIMEOUT_MS: intFromString(100, 60_000).default(10_000),
    ML_ASSET_OVERRIDE: z.string().optional().default(''),

    // ── TWAK (BSC self-custody signing) ──
    TWAK_ACCESS_ID: z.string().optional().default(''),
    TWAK_HMAC_SECRET: z.string().optional().default(''),
    TWAK_ENABLED: z
      .string()
      .optional()
      .transform((v) => v === 'true'),

    // ── CoinMarketCap ──
    CMC_API_KEY: z.string().optional().default(''),

    // ── CoinGecko (optional — raises rate limits for price/replay) ──
    COINGECKO_API_KEY: z.string().optional().default(''),

    // ── SoSoValue ──
    SOSO_VALUE_API_KEY: z.string().optional().default(''),

    // ── SoDEX (ValueChain orderbook execution) ──
    SODEX_API_KEY_NAME: z.string().optional().default(''),
    SODEX_API_KEY_PRIVATE: z.string().optional().default(''),
    SODEX_ACCOUNT_ID: z.string().optional().default(''),
    SODEX_SYMBOL_ID: z.string().optional().default('1'),
    SODEX_SYMBOL: z.string().optional().default('vBTC_vUSDC'),
    SODEX_NETWORK: z.preprocess(
      (v) => (v === '' ? undefined : v),
      z.enum(['mainnet', 'testnet']).optional().default('testnet'),
    ),

    // ── x402 pay-per-request (CMC consumer — EVM/Base) ──
    X402_ENABLED: z
      .string()
      .optional()
      .transform((v) => v === 'true'),
    X402_PRIVATE_KEY: z.string().optional().default(''),

    // ── x402-over-Hedera merchant (exact-hedera scheme) ──
    // Master switch for the pay-per-signal merchant + self-facilitator.
    // When true, /paid/* routes require an HBAR payment that settles on
    // Hedera testnet. Uses the HEDERA_OPERATOR_* account as the payee.
    X402_MERCHANT_ENABLED: z
      .string()
      .optional()
      .transform((v) => v === 'true'),
    // CAIP-2 network for the exact-hedera scheme (hedera:testnet / hedera:mainnet).
    X402_HEDERA_NETWORK: z.string().optional().default('hedera:testnet'),
    // Default price per paid query, in HBAR (decimal).
    X402_PRICE_HBAR: floatFromString().default(0.5),
    // Max seconds a signed HBAR payment may stay valid.
    X402_PAYMENT_TIMEOUT_SECONDS: intFromString(1, 3600).default(120),
    // Merchant payee account id (defaults to HEDERA_OPERATOR_ID at runtime).
    X402_MERCHANT_PAYEE: z.string().optional().default(''),
    // HCS topic for payment-receipt notarization (defaults to HEDERA_HCS_TOPIC_ID).
    X402_HCS_TOPIC_ID: z.string().optional().default(''),
    // Optional external facilitator URL (kept for future use; self-facilitation is default).
    X402_FACILITATOR_URL: z.string().optional().default(''),
    // Public base URL used inside x402 resource metadata when the API sits
    // behind the web rewrite (for example https://lenitnes.example/api).
    X402_PUBLIC_BASE_URL: z.string().url().optional().default(''),
    // HBAR to fund a freshly-generated payer account (setup script).
    X402_PAYER_FUND_HBAR: floatFromString().default(20),

    // ── Agentic Markets in-window: HTS access + challenge staking ──
    // Master switch for HTS access-credential issuance on paid listings.
    MARKET_ACCESS_ENABLED: z
      .string()
      .optional()
      .transform((v) => v === 'true'),
    // Mirror-node base for NFT ownership verification.
    MARKET_ACCESS_MIRROR_URL: z.string().url().default('https://testnet.mirrornode.hedera.com'),
    // JSON-RPC relay for read-only contract views (writes go direct HAPI).
    HEDERA_EVM_RPC_URL: z.string().url().default('https://testnet.hashio.io/api'),
    // Deployed SignalChallengeMarket references (set after deploy).
    CHALLENGE_CONTRACT_ID: z.string().optional().default(''),
    CHALLENGE_CONTRACT_ADDRESS: evmAddress.default(''),
    CHALLENGE_MIN_STAKE_TINYBAR: intFromString(1).default(100_000),
    CHALLENGE_RESOLVER_ACCOUNT_ID: z.string().optional().default(''),
    // Comma-separated payer account IDs that are ours (pre-window x402 payer
    // wallets, market-maker accounts). Ledger counts them as internal/demo.
    MARKET_INTERNAL_PAYERS: z.string().optional().default('0.0.9832906'),

    // ── EVM / per-chain ──
    ARBITRUM_CHAIN_ID: intFromString().default(421614),
    ARBITRUM_RPC_URL: z.string().url().default('https://sepolia-rollup.arbitrum.io/rpc'),
    ARBITRUM_SWAP_ROUTER: z.string().default('0x101F443B4D1b059569C6452319124001853b2156'),
    ARB_SIGNAL_REGISTRY_ADDRESS: evmAddress.default(''),
    ARB_TRADE_EXECUTOR_ADDRESS: evmAddress.default(''),
    ARBITRUM_DEFAULT_TOKEN_IN: z.string().default(''),
    ARBITRUM_DEFAULT_TOKEN_OUT: z.string().default('0xUNDERLYING_PLACEHOLDER'),

    ROBINHOOD_CHAIN_ID: intFromString().default(84531),
    ROBINHOOD_RPC_URL: z.string().url().default('https://rpc.testnet.chain.robinhood.com'),
    ROBINHOOD_SWAP_ROUTER: z.string().default(''),
    RH_SIGNAL_REGISTRY_ADDRESS: evmAddress.default(''),
    RH_TRADE_EXECUTOR_ADDRESS: evmAddress.default(''),
    ROBINHOOD_DEFAULT_TOKEN_IN: z.string().default(''),
    ROBINHOOD_DEFAULT_TOKEN_OUT: z.string().default('0xUNDERLYING_PLACEHOLDER'),

    BNB_CHAIN_ID: intFromString().default(97),
    BNB_RPC_URL: z.string().url().default('https://data-seed-prebsc-1-s1.binance.org:8545/'),
    BNB_SWAP_ROUTER: z.string().default('0xD99D1C33f9fC3444f8101754aBC46B524bA2C6BD'),
    BNB_SIGNAL_REGISTRY_ADDRESS: evmAddress.default(''),
    BNB_TRADE_EXECUTOR_ADDRESS: evmAddress.default(''),
    BNB_DEFAULT_TOKEN_IN: z.string().default(''),
    BNB_DEFAULT_TOKEN_OUT: z.string().default('0xUNDERLYING_PLACEHOLDER'),

    // ── Propr (Hyperliquid perps via the Propr API) ──
    // The perp venue that can take live SHORTS + longs on assets the
    // spot registry omits (ZEC/SOL/SUI/ARB). Gated behind BOTH
    // TRADING_ENABLED (the master kill switch) AND PROPR_ENABLED.
    // Default: off. Get a key at https://app.propr.xyz/settings.
    PROPR_ENABLED: z
      .string()
      .optional()
      .transform((v) => v === 'true'),
    PROPR_API_KEY: z.string().optional().default(''),
    PROPR_API_URL: z.string().url().default('https://api.propr.xyz/v1'),
    PROPR_WS_URL: z.string().url().default('wss://api.propr.xyz/ws'),
    // Pin a specific account; otherwise the adapter auto-discovers via
    // funded → competition → challenge (3-tier findTradeableAccountId).
    PROPR_ACCOUNT_ID: z.string().optional().default(''),
    PROPR_MIN_NOTIONAL_USD: floatFromString().default(20),
    // ISO timestamp after which no NEW Propr positions open (use for
    // competition end-times so nothing opens into a freeze). Empty = always open.
    PROPR_OPEN_UNTIL: z.string().optional().default(''),
    PROPR_MAX_NOTIONAL_USD: floatFromString().default(500),
    // Leverage to use (clamped to the per-asset venue cap). Default 1x.
    PROPR_LEVERAGE: intFromString(1, 100).default(1),
    // Attach conviction-scaled stop-loss + take-profit to every fill.
    // Defaults ON (v !== 'false') — naked positions are unsafe.
    PROPR_SL_TP_ENABLED: z
      .string()
      .optional()
      .transform((v) => v !== 'false'),
    // Notarize every fill to Hedera HCS (best-effort). Defaults ON.
    PROPR_NOTARIZE: z
      .string()
      .optional()
      .transform((v) => v !== 'false'),

    // ── Misc ──
    GROVE_CHAIN_ID: intFromString().default(37111),
  })
  .superRefine((data, ctx) => {
    // Cross-field rules — only what zod can't express declaratively.

    // TWAK enabled ⇒ credentials must be set
    if (data.TWAK_ENABLED && (!data.TWAK_ACCESS_ID || !data.TWAK_HMAC_SECRET)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['TWAK_ACCESS_ID'],
        message: 'TWAK_ENABLED=true requires both TWAK_ACCESS_ID and TWAK_HMAC_SECRET to be set',
      });
    }

    // Propr enabled ⇒ API key must be set
    if (data.PROPR_ENABLED && !data.PROPR_API_KEY) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['PROPR_API_KEY'],
        message: 'PROPR_ENABLED=true requires PROPR_API_KEY to be set',
      });
    }

    // x402 enabled ⇒ private key must be set
    if (data.X402_ENABLED && !data.X402_PRIVATE_KEY) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['X402_PRIVATE_KEY'],
        message: 'X402_ENABLED=true requires X402_PRIVATE_KEY to be set',
      });
    }

    // x402 merchant enabled ⇒ Hedera operator credentials required
    if (data.X402_MERCHANT_ENABLED && (!data.HEDERA_OPERATOR_ID || !data.HEDERA_OPERATOR_KEY)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['HEDERA_OPERATOR_ID'],
        message: 'X402_MERCHANT_ENABLED=true requires HEDERA_OPERATOR_ID and HEDERA_OPERATOR_KEY',
      });
    }

    // Live mode + non-MOCK agent ⇒ treasury key required
    if (data.TREASURY_MODE === 'live' && !data.TREASURY_PRIVATE_KEY && !data.MOCK_AGENT) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['TREASURY_PRIVATE_KEY'],
        message: 'TREASURY_MODE=live requires TREASURY_PRIVATE_KEY (or set MOCK_AGENT=1 to bypass)',
      });
    }
  });

export type ValidatedEnv = z.infer<typeof envSchema>;

/**
 * Validate process.env against envSchema. Returns the parsed env
 * on success, or throws with a formatted, all-at-once error on
 * failure (so the operator sees every missing / malformed var in
 * one shot instead of fixing them one at a time across restarts).
 */
export function validateEnv(env: NodeJS.ProcessEnv = process.env): ValidatedEnv {
  const result = envSchema.safeParse(env);
  if (result.success) return result.data;

  const issues = result.error.issues.map((iss) => {
    const path = iss.path.length ? iss.path.join('.') : '<root>';
    return `  • ${path}: ${iss.message}`;
  });
  const err = new Error(
    `Environment validation failed (${result.error.issues.length} issue${result.error.issues.length === 1 ? '' : 's'}):\n${issues.join('\n')}\n\n` +
      `See apps/api/src/config-schema.ts for the canonical list of required\n` +
      `and optional env vars. .env.example is the source of truth.`,
  );
  (err as Error & { validationIssues?: unknown }).validationIssues = result.error.issues;
  throw err;
}
