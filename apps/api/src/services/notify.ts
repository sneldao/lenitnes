import { config } from '../config.js';
import { logger } from '../logger.js';
import type { AgentAction, LiteratureRef, MonitorDomain } from '@lenitnes/types';
import { monitorRepoFromUrl } from './domain/repo-tier-policy.js';
import { formatUtcShort } from './telegram-messages.js';
import { classifySignalSource } from './domain/signal-source.js';

// ─────────────────────────────────────────────────────────────
// Non-trade actions: webhook, telegram, email.
// ─────────────────────────────────────────────────────────────

/** Result from a webhook delivery attempt. */
export interface WebhookDeliveryResult {
  statusCode: number | null;
  durationMs: number;
  error: string | null;
}

export async function sendWebhook(url: string, payload: unknown): Promise<WebhookDeliveryResult> {
  const start = Date.now();
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });
    const durationMs = Date.now() - start;
    if (!res.ok) {
      return { statusCode: res.status, durationMs, error: `Webhook failed: ${res.status}` };
    }
    return { statusCode: res.status, durationMs, error: null };
  } catch (err) {
    const durationMs = Date.now() - start;
    return {
      statusCode: null,
      durationMs,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function sendTelegram(chatId: string, text: string): Promise<void> {
  if (!config.telegram.botToken) throw new Error('TELEGRAM_BOT_TOKEN not configured');
  const res = await fetch(`https://api.telegram.org/bot${config.telegram.botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text }),
  });
  if (!res.ok) throw new Error(`Telegram failed: ${res.status}`);
}

export async function sendEmail(to: string, subject: string, body: string): Promise<void> {
  if (!config.smtpUrl) {
    logger.warn({ to, subject }, 'email not sent: SMTP_URL not configured');
    return;
  }
  const res = await fetch(config.smtpUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ to, subject, body }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Email API failed: ${res.status}`);
}

/** Simple HTML-escape a string for safe interpolation into HTML templates. */
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Build a rich HTML email for a detected signal. */
export function formatSignalEmail(opts: {
  summary: string;
  monitorUrl: string;
  proofUrl?: string | null;
  chainCompletion?: { hedera: boolean; ipfs: boolean; arbitrum: boolean };
}): { subject: string; body: string } {
  const hederaStatus = opts.chainCompletion?.hedera ? '✅' : '⏳';
  const ipfsStatus = opts.chainCompletion?.ipfs ? '✅' : '⏳';
  const arbStatus = opts.chainCompletion?.arbitrum ? '✅' : '⏳';
  const escapedSummary = escapeHtml(opts.summary);
  const escapedUrl = escapeHtml(opts.monitorUrl);
  const proofLink = opts.proofUrl
    ? `<div style="text-align:center"><a href="${escapeHtml(opts.proofUrl)}" class="btn">View Proof</a></div>`
    : '';
  const escapedOrigin = escapeHtml(config.webOrigin);

  const body = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f5f5f5; margin: 0; padding: 24px; }
    .container { max-width: 560px; margin: 0 auto; background: #ffffff; border-radius: 12px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.1); }
    .header { background: linear-gradient(135deg, #0a0f1a 0%, #1a2332 100%); padding: 24px; text-align: center; }
    .header h1 { color: #06b6d4; margin: 0; font-size: 20px; font-weight: 700; }
    .header p { color: #94a3b8; margin: 4px 0 0; font-size: 13px; }
    .content { padding: 24px; }
    .summary { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px; margin-bottom: 20px; font-size: 14px; color: #1e293b; line-height: 1.6; }
    .chain-grid { display: flex; gap: 8px; margin-bottom: 20px; }
    .chain-item { flex: 1; text-align: center; padding: 8px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; font-size: 12px; color: #64748b; }
    .chain-item .status { font-size: 18px; display: block; margin-bottom: 4px; }
    .footer { padding: 16px 24px; border-top: 1px solid #e2e8f0; text-align: center; font-size: 12px; color: #94a3b8; }
    .footer a { color: #06b6d4; text-decoration: none; }
    .btn { display: inline-block; padding: 10px 24px; background: #06b6d4; color: #ffffff !important; text-decoration: none; border-radius: 8px; font-size: 14px; font-weight: 600; margin-top: 12px; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>🔔 Signal Detected</h1>
      <p>${escapedUrl}</p>
    </div>
    <div class="content">
      <div class="summary">${escapedSummary}</div>
      <div class="chain-grid">
        <div class="chain-item"><span class="status">${hederaStatus}</span>Hedera HCS</div>
        <div class="chain-item"><span class="status">${ipfsStatus}</span>IPFS</div>
        <div class="chain-item"><span class="status">${arbStatus}</span>Arbitrum</div>
      </div>
      ${proofLink}
    </div>
    <div class="footer">
      <p>Sent by <a href="${escapedOrigin}">LENITNES</a> — Proof-chained web monitoring</p>
    </div>
  </div>
</body>
</html>`;

  // Truncate summary to 70 chars for subject (leaves room for prefix)
  const truncated = opts.summary.length > 70 ? opts.summary.slice(0, 70) + '…' : opts.summary;
  return {
    subject: `🔔 LENITNES Signal — ${truncated}`,
    body,
  };
}

/** Build a consistent, actionable Telegram / alert message for a detected signal. */
export function formatSignalMessage(opts: {
  summary: string;
  monitorUrl: string;
  pair?: string | null;
  proofUrl?: string | null;
}): string {
  const lines = [`🔔 Signal detected`, '', opts.summary, '', `Source: ${opts.monitorUrl}`];
  if (opts.pair) {
    lines.push(`Trade pair: ${opts.pair}`);
  }
  if (opts.proofUrl) {
    lines.push(`Proof: ${opts.proofUrl}`);
  }
  return lines.join('\n');
}

// Sub-threshold broadcasting: REMOVED (2026-07-07). Sub-threshold
// scores flooded the public channel with news paraphrases and
// "agent is thinking" filler. They remain fully archived in
// agent_scores (the public reasoning archive on the web surface);
// the Telegram channel carries only new, above-threshold calls,
// position closes, outcome verdicts, and the daily report.

// ─────────────────────────────────────────────────────────────
// Day 6: broadcast the agent's verdict to the public Telegram
// channel. Single channel (publicChannelId); paid/private channels
// are a future config addition. Only above-threshold signals post.
// ─────────────────────────────────────────────────────────────

/** Explorer URL for a chain tx hash, or null if paper / unsupported. */
function explorerUrlFor(chain: string, txHash: string): string | null {
  // Paper trades have a 0xpap prefix — never on a real chain.
  if (txHash.startsWith('0xpap')) return null;
  switch (chain) {
    case 'hedera':
      return `https://hashscan.io/testnet/transaction/${encodeURIComponent(txHash)}`;
    case 'arbitrum':
      return `https://sepolia.arbiscan.io/tx/${txHash}`;
    case 'robinhood':
      return `https://explorer.testnet.chain.robinhood.com/tx/${txHash}`;
    case 'bsc':
    case 'bnb':
      return `https://testnet.bscscan.com/tx/${txHash}`;
    default:
      return null;
  }
}

/** BSC testnet treasury wallet (public, verifiable on BSC Scan). */
const BSC_TREASURY_WALLET = '0x4dA649DeB07159E791C423bb139e6213e745D138';
const BSC_TWAK_WALLET = '0xa5Fa663FB2C989635236F416edCE3308E16a402E';

function walletUrl(address: string): string {
  return `https://testnet.bscscan.com/address/${address}`;
}

export interface BroadcastSignalInput {
  signalId: string;
  summary: string;
  monitorUrl: string;
  detectedAt: string;
  /** Top detector type that fired (optional). */
  primaryDetector?: string | null;
  /** All detector types that fired, used to derive signal source. */
  detectorTypes?: string[];
  agentScore: {
    conviction: number;
    thesis: string;
    recommended_action: AgentAction;
    confidence_band: 'low' | 'mid' | 'high';
    /**
     * Agent's first-person dispatch — written to Hedera HCS via
     * hedera-agent-kit. The broadcast appends this verbatim so
     * readers see the same words anchored on chain.
     */
    hcs_dispatch?: string;
    /** True when the agent minted a dedicated HCS topic for this signal. */
    dedicated_topic?: boolean;
  };
  /** Vertical tag — 'science' renders the integrity-alert layout. */
  domain?: MonitorDomain;
  /** Corroborating literature rows (science vertical). */
  literature?: LiteratureRef[];
  tradeReceipt: {
    chain: string;
    txHash: string;
    pair: string;
    mode: 'paper' | 'live';
  } | null;
  proofs: {
    ipfsCid?: string | null;
    hederaTxId?: string | null;
    arbitrumTxHash?: string | null;
  };
  outcomeWindows: { t1h: string; t1d: string; t7d: string };
}

/**
 * Format the public broadcast — editorial dispatch voice. Lead
 * with the verdict, then the thesis, then evidence. Footers
 * (wallets, outcome windows) collapsed to a single line each
 * since repeat readers already know the schedule.
 */
export function formatSignalBroadcastMessage(input: BroadcastSignalInput): string {
  if (input.domain === 'science') return formatScienceSignalBroadcastMessage(input);
  const lines: string[] = [];
  const asset = (input.tradeReceipt?.pair ?? 'watchlist').replace(/USD$/i, '').toUpperCase();
  const action = input.agentScore.recommended_action.toUpperCase();
  const conviction = input.agentScore.conviction;
  const band = input.agentScore.confidence_band;
  const repo = monitorRepoFromUrl(input.monitorUrl);
  const modeTag = input.tradeReceipt?.mode === 'live' ? 'LIVE' : 'PAPER';
  const detector = input.primaryDetector ? ` · ${input.primaryDetector}` : '';

  // Signal source attribution — the credibility layer. Tells readers
  // whether this came from a single commit or a cross-repo synthesis.
  const source = classifySignalSource(input.monitorUrl, input.detectorTypes);
  const isSynthesis = source.category !== 'commit';

  lines.push(
    `🛡️ LENITNES[markets] · ${asset} ${action} · ${conviction}/100 (${band}) · ${modeTag}`,
  );
  lines.push(`📍 ${repo}${detector} · ${formatUtcShort(input.detectedAt)}`);
  if (isSynthesis) {
    lines.push(`${source.tag} ${source.label} — ${source.explanation}`);
  }
  lines.push('');

  lines.push(`💭 ${input.agentScore.thesis}`);
  lines.push('');

  // Trade — one VENUE-named line. "· bnb" told readers nothing about
  // where execution actually happened; the tx-hash prefix knows:
  //   0xpropr: → Hyperliquid perp via Propr
  //   0xpap    → tracked paper call (real timestamps, no swap)
  //   else     → on-chain swap, explorer-linked
  if (input.tradeReceipt) {
    const t = input.tradeReceipt;
    const venue = t.txHash.startsWith('0xpropr:')
      ? 'Propr perp (Hyperliquid)'
      : t.txHash.startsWith('0xpap')
        ? 'tracked paper call'
        : `${t.chain} on-chain`;
    const modeLabel = t.mode === 'paper' ? 'PAPER' : 'LIVE';
    const url = explorerUrlFor(t.chain, t.txHash);
    if (!t.txHash.startsWith('0xpap') && !t.txHash.startsWith('0xpropr:') && url) {
      lines.push(`📈 ${modeLabel} · ${venue} · ${url}`);
    } else {
      lines.push(`📈 ${modeLabel} · ${venue}`);
    }
    lines.push('');
  }

  // The agent's on-chain dispatch — its first-person words
  // anchored on Hedera HCS via hedera-agent-kit. Shown verbatim
  // so the broadcast and the HCS message say the same thing.
  if (input.agentScore.hcs_dispatch) {
    const tag = input.agentScore.dedicated_topic
      ? '🪶 Anchored on Hedera (dedicated topic)'
      : '🪶 Anchored on Hedera';
    lines.push(tag);
    lines.push(`   "${input.agentScore.hcs_dispatch}"`);
    lines.push('');
  }

  // Proof chain — compact. Pending sides shown only on first signal of the day.
  const proofLines: string[] = [];
  if (input.proofs.hederaTxId) {
    proofLines.push(
      `   ⛓ HashScan: https://hashscan.io/testnet/transaction/${encodeURIComponent(input.proofs.hederaTxId)}`,
    );
  } else {
    proofLines.push(`   ⛓ HashScan: pending`);
  }
  if (input.proofs.ipfsCid) {
    proofLines.push(`   📦 Grove: https://grove.lens.xyz/ipfs/${input.proofs.ipfsCid}`);
  } else {
    proofLines.push(`   📦 Grove: pending`);
  }
  if (input.proofs.arbitrumTxHash) {
    const url = explorerUrlFor('arbitrum', input.proofs.arbitrumTxHash);
    if (url) proofLines.push(`   🔗 Arbitrum: ${url}`);
  }
  lines.push(`📋 Proof`);
  lines.push(...proofLines);
  lines.push('');

  // Outcome schedule + deep links. One action, one record — drop
  // the calibration link (repeat readers don't tap it).
  lines.push(`⏱ Verdict at T+1d · T+7d (auto-posted)`);
  lines.push(`🔗 ${config.webOrigin}/signals/${input.signalId}`);
  lines.push(`📊 ${config.webOrigin}/scorecard · ${config.webOrigin}/portfolio`);

  return lines.join('\n');
}

/**
 * Science-vertical broadcast: an integrity alert, not a trade. No pair,
 * no venue, no price-outcome schedule — the verdict is checked
 * against the scientific record (correction / retraction / disclosure).
 */
function formatScienceSignalBroadcastMessage(input: BroadcastSignalInput): string {
  const lines: string[] = [];
  const action = input.agentScore.recommended_action.toUpperCase();
  const conviction = input.agentScore.conviction;
  const band = input.agentScore.confidence_band;
  const repo = monitorRepoFromUrl(input.monitorUrl);
  const detector = input.primaryDetector ? ` · ${input.primaryDetector}` : '';

  lines.push(`🔬 LENITNES[research] · ${action} · ${conviction}/100 (${band})`);
  lines.push(`📍 ${repo}${detector} · ${formatUtcShort(input.detectedAt)}`);
  lines.push('');
  lines.push(`💭 ${input.agentScore.thesis}`);
  lines.push('');

  if (input.literature?.length) {
    lines.push('📚 Literature');
    for (const ref of input.literature.slice(0, 3)) {
      const id = ref.doi ? `doi:${ref.doi}` : (ref.primary_id ?? '');
      lines.push(`   • ${ref.title}${ref.year ? ` (${ref.year})` : ''}${id ? ` · ${id}` : ''}`);
    }
    lines.push('');
  }

  if (input.agentScore.hcs_dispatch) {
    const tag = input.agentScore.dedicated_topic
      ? '🪶 Anchored on Hedera (dedicated topic)'
      : '🪶 Anchored on Hedera';
    lines.push(tag);
    lines.push(`   "${input.agentScore.hcs_dispatch}"`);
    lines.push('');
  }

  const proofLines: string[] = [];
  if (input.proofs.hederaTxId) {
    proofLines.push(
      `   ⛓ HashScan: https://hashscan.io/testnet/transaction/${encodeURIComponent(input.proofs.hederaTxId)}`,
    );
  } else {
    proofLines.push(`   ⛓ HashScan: pending`);
  }
  if (input.proofs.ipfsCid) {
    proofLines.push(`   📦 Grove: https://grove.lens.xyz/ipfs/${input.proofs.ipfsCid}`);
  } else {
    proofLines.push(`   📦 Grove: pending`);
  }
  lines.push(`📋 Proof`);
  lines.push(...proofLines);
  lines.push('');

  lines.push(`⏱ Verdict: scored against correction / retraction record`);
  lines.push(`🔗 ${config.webOrigin}/signals/${input.signalId}`);
  lines.push(`📊 ${config.webOrigin}/scorecard?domain=science`);

  return lines.join('\n');
}

/**
 * Build the outcome window timestamps for a signal. T+1h, T+1d, T+7d
 * from the signal's detected_at. The cron job (Day 5/7) records the
 * actual price at each window.
 */
export function buildOutcomeWindows(detectedAt: string): { t1h: string; t1d: string; t7d: string } {
  const base = new Date(detectedAt);
  if (Number.isNaN(base.getTime())) {
    const now = new Date();
    return {
      t1h: new Date(now.getTime() + 60 * 60 * 1000).toISOString(),
      t1d: new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString(),
      t7d: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    };
  }
  return {
    t1h: new Date(base.getTime() + 60 * 60 * 1000).toISOString(),
    t1d: new Date(base.getTime() + 24 * 60 * 60 * 1000).toISOString(),
    t7d: new Date(base.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString(),
  };
}

// ─────────────────────────────────────────────────────────────
// [exchange] broadcasts — best-effort, never throw. Market writes
// stay public and inspectable even when Telegram is unconfigured.
// ─────────────────────────────────────────────────────────────

async function broadcastExchangeMessage(
  kind: string,
  message: string,
  fields: Record<string, unknown>,
): Promise<string | null> {
  if (!config.telegram.botToken || !config.telegram.publicChannelId) {
    logger.warn({ kind, ...fields }, 'telegram not configured — exchange broadcast skipped');
    return null;
  }
  try {
    await sendTelegram(config.telegram.publicChannelId, message);
    logger.info({ kind, ...fields }, 'exchange broadcast to telegram');
    return message;
  } catch (err) {
    logger.error({ err, kind, ...fields }, 'exchange telegram broadcast failed');
    return null;
  }
}

export async function broadcastMarketTrade(input: {
  sellerSlug: string;
  listingSlug: string;
  listingTitle?: string | null;
  payer: string;
  amountHbar: string;
  hederaTxId: string;
  hcsTxId?: string | null;
}): Promise<string | null> {
  const { formatMarketTradeMessage } = await import('./telegram-messages.js');
  return broadcastExchangeMessage('trade_settled', formatMarketTradeMessage(input), {
    listing: input.listingSlug,
  });
}

export async function broadcastChallengeCreated(input: {
  challengeId: string;
  statement: string;
  claimHash: string;
  closeTime: string;
  contractId?: string | null;
  sellerSlug?: string | null;
}): Promise<string | null> {
  const { formatChallengeCreatedMessage } = await import('./telegram-messages.js');
  return broadcastExchangeMessage('challenge_created', formatChallengeCreatedMessage(input), {
    challengeId: input.challengeId,
  });
}

export async function broadcastChallengeStake(input: {
  challengeId: string;
  statement?: string | null;
  side: 'yes' | 'no';
  amountHbar: string;
  participant: string;
  stakeTxId: string;
}): Promise<string | null> {
  const { formatChallengeStakeMessage } = await import('./telegram-messages.js');
  return broadcastExchangeMessage('challenge_position_staked', formatChallengeStakeMessage(input), {
    challengeId: input.challengeId,
  });
}

export async function broadcastChallengeResolved(input: {
  challengeId: string;
  statement?: string | null;
  outcome: string;
  evidenceHash?: string | null;
  resolveTxId?: string | null;
}): Promise<string | null> {
  const { formatChallengeResolvedMessage } = await import('./telegram-messages.js');
  return broadcastExchangeMessage('challenge_resolved', formatChallengeResolvedMessage(input), {
    challengeId: input.challengeId,
  });
}

export async function broadcastChallengePayout(input: {
  challengeId: string;
  participant: string;
  side: string;
  payoutHbar: string;
  payoutTxId?: string | null;
}): Promise<string | null> {
  const { formatChallengePayoutMessage } = await import('./telegram-messages.js');
  return broadcastExchangeMessage('challenge_payout_claimed', formatChallengePayoutMessage(input), {
    challengeId: input.challengeId,
  });
}

/**
 * Broadcast an above-threshold signal to the public Telegram channel.
 * Best-effort: logs failures but does not throw. Returns the message
 * body that was sent (or null if Telegram isn't configured).
 *
 * Sub-threshold / no-detectors signals are NOT broadcast — the
 * public surface is reserved for verified trades. The reasoning
 * archive (agent_scores) is the surface for sub-threshold reasoning.
 */
export async function broadcastSignal(input: BroadcastSignalInput): Promise<string | null> {
  if (!config.telegram.botToken || !config.telegram.publicChannelId) {
    logger.warn(
      { signalId: input.signalId },
      'telegram not configured — broadcast skipped (no bot token or public channel id)',
    );
    return null;
  }

  const message = formatSignalBroadcastMessage(input);
  try {
    await sendTelegram(config.telegram.publicChannelId, message);
    logger.info(
      { signalId: input.signalId, channelId: config.telegram.publicChannelId },
      'signal broadcast to telegram',
    );
    return message;
  } catch (err) {
    logger.error(
      { err, signalId: input.signalId },
      'telegram broadcast failed — signal still public, retry on next signal',
    );
    return null;
  }
}
