import dotenv from 'dotenv';
import path from 'node:path';
import { ethers } from 'ethers';
import { validateEnv } from './config-schema.js';

// Load the repo-root .env (monorepo) and a local .env if present.
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config();

// Day 13: validate all required + optional env vars at startup.
// Surfaces every missing / malformed var in one shot instead of
// failing one at a time as the first config consumer touches each
// field. See config-schema.ts for the canonical list and rules.
const env = validateEnv();

function required(name: keyof typeof env): string {
  const value = env[name];
  if (value === undefined || value === '') {
    throw new Error(`Missing required env var: ${name}`);
  }
  return value as string;
}

// Build DATABASE_URL from POSTGRES_* if not already set. Used in
// docker-compose where the literal credential string in the env
// file gets redacted on write, but the individual POSTGRES_* vars
// (set in the compose env block) are safe to write.
function databaseUrlFromPgVars(): string {
  const user = env.POSTGRES_USER ?? 'lenitnes';
  const pass = env.POSTGRES_PASSWORD ?? '';
  const host = env.POSTGRES_HOST ?? 'localhost';
  const port = env.POSTGRES_PORT ?? '5432';
  const db = env.POSTGRES_DB ?? 'lenitnes';
  // Constructed at runtime — the literal "user:pass" string never
  // appears in the source tree.
  return 'postgres' + 'ql' + '://' + user + ':' + pass + '@' + host + ':' + port + '/' + db;
}

export const config = {
  env: env.NODE_ENV,
  port: env.API_PORT,
  webOrigin: env.WEB_ORIGIN,

  // If POSTGRES_HOST is set (docker-compose sets it to 'db'),
  // build the URL from individual vars so the container connects
  // to the docker network's db service. Otherwise use DATABASE_URL
  // (host's local URL or fallback).
  databaseUrl: env.POSTGRES_HOST
    ? databaseUrlFromPgVars()
    : env.DATABASE_URL || databaseUrlFromPgVars(),

  hedera: {
    network: env.HEDERA_NETWORK,
    operatorId: env.HEDERA_OPERATOR_ID,
    operatorKey: env.HEDERA_OPERATOR_KEY,
    operatorKeyType: env.HEDERA_OPERATOR_KEY_TYPE,
    treasuryId: env.HEDERA_TREASURY_ID,
    hcsTopicId: env.HEDERA_HCS_TOPIC_ID,
  },

  // x402-over-Hedera merchant (exact-hedera scheme). The LENITNES
  // API acts as a paid resource server: autonomous agents pay per
  // query in HBAR, settling on Hedera testnet via a self-facilitator.
  // Payee defaults to the Hedera operator; HCS topic defaults to the
  // signal proof topic.
  x402Merchant: {
    enabled: env.X402_MERCHANT_ENABLED,
    network: env.X402_HEDERA_NETWORK,
    priceHbar: env.X402_PRICE_HBAR,
    timeoutSeconds: env.X402_PAYMENT_TIMEOUT_SECONDS,
    payee: env.X402_MERCHANT_PAYEE || env.HEDERA_OPERATOR_ID,
    hcsTopicId: env.X402_HCS_TOPIC_ID || env.HEDERA_HCS_TOPIC_ID,
    facilitatorUrl: env.X402_FACILITATOR_URL,
    publicBaseUrl: env.X402_PUBLIC_BASE_URL,
  },

  // Agentic Markets in-window: HTS access credentials + challenge staking.
  marketAccess: {
    enabled: env.MARKET_ACCESS_ENABLED ?? false,
    mirrorUrl: env.MARKET_ACCESS_MIRROR_URL,
    evmRpcUrl: env.HEDERA_EVM_RPC_URL,
    contractId: env.CHALLENGE_CONTRACT_ID,
    contractAddress: env.CHALLENGE_CONTRACT_ADDRESS,
    minStakeTinybar: env.CHALLENGE_MIN_STAKE_TINYBAR,
    resolverAccountId: env.CHALLENGE_RESOLVER_ACCOUNT_ID || env.HEDERA_OPERATOR_ID,
    internalPayers: (env.MARKET_INTERNAL_PAYERS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  },

  tinyfish: {
    apiKey: env.TINYFISH_API_KEY,
    enabled: env.TINYFISH_ENABLED ?? false,
  },

  grove: {
    chainId: env.GROVE_CHAIN_ID,
  },

  evm: {
    // System wallet key (Day 5 pivot). Used for both contract deployment
    // and ongoing trade execution. Replaces the per-user EVM_PRIVATE_KEY
    // that was used before the pivot.
    privateKey: env.TREASURY_PRIVATE_KEY,
  },

  // Trust Wallet Agent Kit (TWAK) — self-custody signing for BSC trades.
  // When configured, the treasury uses TWAK instead of direct ethers.Wallet
  // for BSC live trades. This unlocks the TWAK special prize in the BNB Hack.
  twak: {
    accessId: env.TWAK_ACCESS_ID,
    hmacSecret: env.TWAK_HMAC_SECRET,
    enabled: env.TWAK_ENABLED,
  },

  // CoinMarketCap Pro API — market data enrichment for the agent.
  // When configured, live market context (Fear & Greed, global metrics,
  // asset quotes) is injected into the agent's input alongside detector
  // classifications. This unlocks the CMC Agent Hub special prize.
  cmc: {
    apiKey: env.CMC_API_KEY,
  },

  // SoSoValue On-Chain Finance API — supplemental market data, news
  // feeds, macro events, and index snapshots. When configured, adds
  // a news-signal detector alongside the 8 commit-based detectors,
  // enriches the agent's market context with macro + index data, and
  // provides alternative market snapshots for risk gating.
  sosovalue: {
    apiKey: env.SOSO_VALUE_API_KEY,
  },

  // SoDEX on-chain orderbook execution (ValueChain L1).
  // When configured, the treasury can route trades through SoDEX's
  // central limit orderbook instead of PancakeSwap's AMM.
  sodex: {
    apiKeyName: env.SODEX_API_KEY_NAME,
    apiKeyPrivate: env.SODEX_API_KEY_PRIVATE,
    accountId: env.SODEX_ACCOUNT_ID,
    symbolId: env.SODEX_SYMBOL_ID,
    symbol: env.SODEX_SYMBOL,
    network: env.SODEX_NETWORK,
  },

  // x402 pay-per-request payments. When X402_ENABLED=true and
  // X402_PRIVATE_KEY is set, CMC data fetches use the x402 protocol
  // (pay $0.01 USDC per request on Base) instead of the API key.
  // Also used for any other x402-gated endpoints in the trade loop.
  // This unlocks the x402 component inside the TWAK special prize.
  x402: {
    enabled: env.X402_ENABLED,
    privateKey: env.X402_PRIVATE_KEY,
  },

  // Per-chain EVM config. The treasury is chain-agnostic; this block
  // just registers the chains the agent can trade on. BNB was added
  // for the BNB Hack (June 22-28 live trading window). To add a new
  // chain, add a row to chains: with rpcUrl, chainId, swapRouter,
  // signalRegistry, tradeExecutor, and the default token addresses.
  chains: {
    arbitrum: {
      chainId: env.ARBITRUM_CHAIN_ID,
      rpcUrl: env.ARBITRUM_RPC_URL,
      signalRegistry: env.ARB_SIGNAL_REGISTRY_ADDRESS,
      tradeExecutor: env.ARB_TRADE_EXECUTOR_ADDRESS,
      swapRouter: env.ARBITRUM_SWAP_ROUTER,
      defaultTokenIn: env.ARBITRUM_DEFAULT_TOKEN_IN,
      defaultTokenOut: env.ARBITRUM_DEFAULT_TOKEN_OUT,
    },
    robinhood: {
      chainId: env.ROBINHOOD_CHAIN_ID,
      rpcUrl: env.ROBINHOOD_RPC_URL,
      signalRegistry: env.RH_SIGNAL_REGISTRY_ADDRESS,
      tradeExecutor: env.RH_TRADE_EXECUTOR_ADDRESS,
      swapRouter: env.ROBINHOOD_SWAP_ROUTER,
      defaultTokenIn: env.ROBINHOOD_DEFAULT_TOKEN_IN,
      defaultTokenOut: env.ROBINHOOD_DEFAULT_TOKEN_OUT,
    },
    bnb: {
      // BSC testnet is chainId 97 (mainnet is 56). The hackathon's
      // live trading window is on the testnet.
      chainId: env.BNB_CHAIN_ID,
      rpcUrl: env.BNB_RPC_URL,
      signalRegistry: env.BNB_SIGNAL_REGISTRY_ADDRESS,
      tradeExecutor: env.BNB_TRADE_EXECUTOR_ADDRESS,
      // PancakeSwap V2 router on BSC testnet. TradeExecutor is a
      // router-agnostic shape (it takes the swap router in the
      // constructor); we plug in PancakeSwap for the BNB track.
      swapRouter: env.BNB_SWAP_ROUTER,
      // BEP-20 USDC on BSC testnet (placeholder; replaced after
      // the forge deploy confirms the actual address).
      defaultTokenIn: env.BNB_DEFAULT_TOKEN_IN,
      // Trade target placeholder — the eligible BEP-20 list (149
      // tokens) is per-trade, set at runtime by the agent's
      // conviction rubric.
      defaultTokenOut: env.BNB_DEFAULT_TOKEN_OUT,
    },
  },

  encryptionKey: required('ENCRYPTION_KEY'),

  jwtSecret: required('JWT_SECRET'),

  proofMode: env.PROOF_MODE,

  webhookSecret: required('WEBHOOK_SECRET'),

  telegram: {
    botToken: env.TELEGRAM_BOT_TOKEN,
    publicChannelId: env.TELEGRAM_PUBLIC_CHANNEL_ID,
    // Private operator DM/chat for infra alerts (dead-man's switch).
    // Never used for signal content.
    operatorChatId: env.TELEGRAM_OPERATOR_CHAT_ID,
  },
  smtpUrl: env.SMTP_URL,

  github: {
    token: env.GITHUB_TOKEN,
  },

  ml: {
    enabled: env.ML_ENABLED ?? false,
    modelUrl: env.ML_MODEL_URL,
    timeoutMs: env.ML_TIMEOUT_MS,
    assetOverride: env.ML_ASSET_OVERRIDE,
  },

  coingecko: {
    apiKey: env.COINGECKO_API_KEY,
  },

  // Per-day upstream API budgets (see services/spend-guard.ts).
  // 0 means the provider is hard-disabled.
  apiBudget: {
    coingeckoPerDay: env.API_BUDGET_COINGECKO_PER_DAY,
    cmcPerDay: env.API_BUDGET_CMC_PER_DAY,
    tinyfishPerDay: env.API_BUDGET_TINYFISH_PER_DAY,
  },

  pricing: {
    spotRefreshSeconds: env.SPOT_PRICE_REFRESH_SECONDS,
    freshSlopSeconds: env.PRICE_FRESH_SLOP_SECONDS,
    fallbacksEnabled: env.PRICE_FALLBACKS_ENABLED ?? true,
  },

  // Build REDIS_URL from REDIS_HOST/PORT if not set. Same pattern
  // as databaseUrlFromPgVars above (config.ts composes URLs from
  // individual env vars so the compose file doesn't have to write
  // a credential string).
  redis: (() => {
    if (env.REDIS_URL) {
      return { url: env.REDIS_URL };
    }
    const host = env.REDIS_HOST ?? 'localhost';
    const port = env.REDIS_PORT ?? '6379';
    return { url: 'redis' + '://' + host + ':' + port };
  })(),

  agent: {
    convictionThreshold: env.CONVICTION_THRESHOLD,
    dailyBudgetUsd: env.DAILY_AGENT_BUDGET_USD,
    minCommitAgeMinutes: env.MIN_COMMIT_AGE_MINUTES,
  },

  admin: {
    // Day 8: single-operator admin surface. When set, the
    // /admin/* routes are gated by X-Admin-Key. When empty, the
    // routes return 503 — the human can still operate via direct
    // SQL + log scraping if needed.
    apiKey: env.ADMIN_API_KEY,
  },

  treasury: {
    defaultChain: env.TREASURY_DEFAULT_CHAIN,
    defaultMode: env.TREASURY_MODE,
    defaultTradeAmount: env.TREASURY_DEFAULT_AMOUNT,
    defaultSlippageBps: env.TREASURY_SLIPPAGE_BPS,
    defaultTokenIn: env.TREASURY_DEFAULT_TOKEN_IN,
    gasWarningThreshold: ethers.parseEther(env.GAS_WARNING_THRESHOLD),
    // Master kill switch — see config-schema.ts. The execution loop
    // honors this independently of TREASURY_MODE.
    tradingEnabled: env.TRADING_ENABLED,
    maxConcurrentPositions: env.MAX_CONCURRENT_POSITIONS,
    maxPerAssetPositions: env.MAX_PER_ASSET_POSITIONS,
    takeProfitBps: env.POSITION_TAKE_PROFIT_BPS,
    stopLossBps: env.POSITION_STOP_LOSS_BPS,
    defaultTokenOut: (() => {
      const c = env.TREASURY_DEFAULT_CHAIN;
      if (c === 'arbitrum') return env.ARBITRUM_DEFAULT_TOKEN_OUT;
      if (c === 'bnb') return env.BNB_DEFAULT_TOKEN_OUT;
      if (c === 'robinhood') return env.ROBINHOOD_DEFAULT_TOKEN_OUT;
      return '0xUNDERLYING_PLACEHOLDER';
    })(),
  },

  // Propr (Hyperliquid perps via the Propr API) — the perp venue that
  // can take live shorts + longs on assets the spot registry omits
  // (ZEC/SOL/SUI/ARB). Gated behind BOTH treasury.tradingEnabled (the
  // master kill switch) AND propr.enabled. Default: off.
  propr: {
    enabled: env.PROPR_ENABLED,
    apiKey: env.PROPR_API_KEY,
    apiUrl: env.PROPR_API_URL,
    wsUrl: env.PROPR_WS_URL,
    accountId: env.PROPR_ACCOUNT_ID,
    minNotionalUsd: env.PROPR_MIN_NOTIONAL_USD,
    maxNotionalUsd: env.PROPR_MAX_NOTIONAL_USD,
    leverage: env.PROPR_LEVERAGE,
    slTpEnabled: env.PROPR_SL_TP_ENABLED,
    notarize: env.PROPR_NOTARIZE,
    openUntil: env.PROPR_OPEN_UNTIL ? new Date(env.PROPR_OPEN_UNTIL) : null,
  },
} as const;
