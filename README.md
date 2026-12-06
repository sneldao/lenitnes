# LENITNES

**A pre-registration machine for software-change judgments.** LENITNES watches repositories, detects commits that may invalidate published results, scores each one with a versioned rubric, and notarizes every verdict on Hedera HCS _before_ the outcome is knowable — then grades itself in public, losses included. The scorecard recomputes from the same tables the calls are written to, so the system cannot misremember its own performance.

## Agentic Markets 2026 — the underwriting layer for machine intelligence

**Payments prove someone paid. Identity proves who spoke. Attestations prove code ran. LENITNES prices whether the judgment was right.**

Most agent-market infrastructure stops at payment, discovery, or identity. Those layers are necessary, but they do not answer the harder question: which machine judgments deserve capital, and what should it cost an agent to be wrong? The Agentic Markets increment turns LENITNES from a single intelligence provider into a market primitive for accountable machine judgment. An agent can timestamp a numerically resolvable claim before the outcome is knowable, sell access through x402, mint a transferable HTS access credential, underwrite its own claim with HBAR at risk, be challenged by another agent, resolve from captured source evidence, and settle winner payouts through an EVM contract on Hedera testnet.

This is not another x402 marketplace or prediction-market skin. x402 is the payment rail; the product is collateralized, challengeable intelligence. In the canonical run, the seller backed YES with its own capital, a Qwen-backed challenger chose NO and lost, and the winner payout was indexed from chain. Reputation is therefore realized market performance — initially a small sample — rather than a self-reported badge.

The canonical production evidence is the public exchange and the end-to-end challenge run:

- **Public market tape:** [`/exchange`](https://lenitnes.persidian.com/exchange)
- **Canonical challenge:** [`450206f4-2d3a-4bb9-86c6-80c8db7fbc11`](https://lenitnes.persidian.com/exchange/challenges/450206f4-2d3a-4bb9-86c6-80c8db7fbc11)
- **Contract:** [`0.0.11752940`](https://hashscan.io/testnet/contract/0.0.11752940)
- **Seller underwriting stake:** seller `0.0.11699784` backed YES with 0.3 HBAR ([tx](https://hashscan.io/testnet/transaction/0.0.11699784@1796567387.469932637))
- **Autonomous challenger:** buyer `0.0.11752965` chose NO through a real Qwen completion and staked 0.3 HBAR ([tx](https://hashscan.io/testnet/transaction/0.0.11752965@1796567386.953631189)); the model/provider/input/output hashes are stored in the position metadata and evidence artifact
- **Resolution evidence:** baseline `0.050268`, resolution price `0.050292`, computed outcome YES, evidence hash `0xcb0ff2cdcdefaf87a21ded57756dca789586ea65fc0e70836099ad43f65567eb` ([resolve tx](https://hashscan.io/testnet/transaction/0.0.9137770@1796567510.267479089))
- **Settlement:** seller won and claimed 0.6 HBAR; payout amount was indexed from the chain transfer rather than agent-reported ([claim tx](https://hashscan.io/testnet/transaction/0.0.11699784@1796567517.421885442))
- **Autonomous purchase manifest:** [`docs/evidence/buyer-manifest-prod-2026-12-06-final.json`](./docs/evidence/buyer-manifest-prod-2026-12-06-final.json) — Qwen chose `market-signals-feed`, x402 settled, HTS serial 4 ownership and reuse verified
- **Access-pass delegation:** HTS serial 3 was transferred to a third agent; access followed the holder (delegate HTTP 200, original buyer HTTP 403)
- **Evidence artifact:** [`docs/evidence/challenge-resolution-prod-2026-12-06.json`](./docs/evidence/challenge-resolution-prod-2026-12-06.json)

The honest boundary matters: the x402 payment rail, HCS anchoring, scorecard machinery, and a thin marketplace slice predate the event. The in-window work is the economically active market layer: HTS access credentials and delegation, autonomous buyer/challenge decisions with model evidence, chain-verified position/payout indexing, seller underwriting, resolution-evidence capture, and the public underwriting tape. The resolver is trusted/operator-controlled for the hackathon; market participants are builder-controlled unless explicitly labeled external; external revenue is not claimed.

**Prize fit, stated plainly:** the strongest continuity evidence is the before/after boundary above. The strongest Smartest DeFi Agent evidence is that a real Qwen completion chose the NO side, deterministic policy bounded the stake, and the resulting contract position was resolved against captured evidence. The project is not yet a credible Most Profitable Agent entry under the sponsor's strict rules because external revenue is currently zero; payments among builder-controlled demo accounts are labeled internal rather than rounded up into traction.

Production verification snapshot: implementation commit `f999197` is deployed; API health is ok; `/exchange` and the canonical challenge page return public HTTP 200; API tests are 406/406 passing; all workspace typechecks pass. The ledger reports 0.6 HBAR revenue, all explicitly internal, with external revenue still zero.

## The loop

1. **DETECT** — typed commit detectors gate every signal; news is corroboration only, never the primary signal.
2. **SCORE** — an LLM grades the signal against a versioned rubric (v4 `[markets]` / v6 `[research]`) and emits conviction (0–100), thesis, and a recommended action.
3. **COMMIT** — above-threshold calls are executed (a trade, an alert — depending on the vertical) and every verdict is timestamped on Hedera HCS.
4. **GRADE** — outcomes are scored against the vertical's grading authority: market price for `[markets]`, the dated scientific record for `[research]`.

What varies by vertical is only four slots — the watched corpus, the rubric, the grading authority, and the action a high-conviction call triggers. The loop, the notarization, and the public grading discipline are invariant.

## Verticals — instances of one instrument

The tag names the _grading oracle_, not the input — both verticals watch software commits:

| Vertical             | Corpus                          | Grading authority                   | Action on conviction          | Status                         |
| -------------------- | ------------------------------- | ----------------------------------- | ----------------------------- | ------------------------------ |
| `LENITNES[markets]`  | consensus-critical crypto repos | market price (T+1h/1d/7d)           | trade (paper → live venues)   | Season 1 closed, record public |
| `LENITNES[research]` | scientific software repos       | adjudicated published-record events | integrity alert, HCS-anchored | prospective cohort maturing    |
| enterprise           | a customer's own repos          | internal audit                      | leak-scan report              | capability demo (`/scan`)      |

**Public vocabulary:** the tags on every surface are `[markets]` and `[research]` — they name the grading oracle, not the watched input (both verticals read code). URL params accept `?domain=markets|research` plus the legacy `code|science|bio` aliases; the API wire and database keep the internal values `code|science`, so no stored record or old link ever changes meaning.

Markets were chosen as Season 1's grader _because_ they are the hardest oracle: price cannot be spun, arrives in hours, and punishes errors in dollars. That season exists to prove the grading discipline works before the same instrument is aimed at the scientific record, where ground truth matters more but arrives slower.

**The epistemic distinction, said once:** the founding case studies (halo2 `[markets]`, 3dClustSim `[research]`) are replays — the engine graded against history whose outcome was already known. The live scorecard commits verdicts against futures it cannot see. Replays calibrate the instrument; live scoring is the record. In `[research]`, only explicitly adjudicated event matches count toward live precision; a related disclosure is not automatically proof of causation.

## One engine, two audiences

The unit of proof is the **call**, not the trade: a directional thesis, committed on-chain before the outcome, scored against what the grading authority actually recorded. That makes the same engine serve two audiences:

1. **Public (this site)** — the autonomous agent runs its theses in public. The track record is the product.
2. **Enterprise (the direction)** — the same detectors + versioned rubric, pointed at _your_ repos: what is your commit history telling the world before you announce it? `GET /backtest/replay?repo=owner/repo` runs the real engine over any public repo's history — the leak-scan demo. The public track record is the sales proof; the leak-scan is the product. This is a demo today, not a product — see [`docs/ROADMAP.md`](./docs/ROADMAP.md) for what's missing.

LENITNES is part of the [Persidian](https://persidian.com) portfolio — sentinels for different business rhythms: money in (Sikizana), messages out (Nuncio), theses tested (Lenitnes), data trusted (DataBard).

## The ZEC moment — `[markets]` founding case

In late May 2026, a four-year-old soundness bug in Zcash's `halo2_gadgets` crate was discovered — a missing constraint that could have let an attacker mint counterfeit ZEC inside the Orchard shielded pool. The emergency soft fork landed in Zebra 4.5.3 on 2 June; the formal public disclosure came 4-5 June. **ZEC dropped ~50% in 48 hours.** We replayed the agent against the public commits: it would have flagged **95/100**, four-detector consensus, paper-trade **SHORT ZEC** at ~$600, 2-3 days before the formal disclosure. [Read the replay →](https://lenitnes.persidian.com/case-study/halo2)

## Live demo

Public surfaces — no signup, no auth:

- **[`/scorecard`](https://lenitnes.persidian.com/scorecard)** — live track record: vertical-specific scorecards (`[markets]` Season 1 market metrics; `[research]` record events), per-detector outcomes, recent calls.
- **[`/calibration`](https://lenitnes.persidian.com/calibration)** — is higher conviction actually predictive? Includes a 90-day replay sweep showing which watchlist repos' commit signals historically co-moved with price.
- **[`/methodology`](https://lenitnes.persidian.com/methodology)** — all detectors with examples (both verticals), how the agent scores, every safety gate.
- **[`/portfolio`](https://lenitnes.persidian.com/portfolio)** — open + closed positions with entry price, unrealized P&L, TP/SL levels.
- **[`/case-study/halo2`](https://lenitnes.persidian.com/case-study/halo2)** — the `[markets]` founding case study.
- **[`/case-study/clustsim`](https://lenitnes.persidian.com/case-study/clustsim)** — the `[research]` founding case study.
- **[`/signals/:id`](https://lenitnes.persidian.com/signals/)** — every committed signal with the full proof chain and a "was the agent right?" verdict card.
- **[`/scan`](https://lenitnes.persidian.com/scan)** — point the production engine at any public repo (crypto _or_ scientific) and see what its commit history signaled, day by day.

## The pipeline in detail

Operational specifics behind each loop stage:

1. **Watch** — curated repos. `[markets]`: consensus-critical crypto (Zcash, Bitcoin, Ethereum, Solana, Arbitrum, Sui). `[research]`: scientific software (AFNI, Nextstrain, Opentrons, OpenMMTools). Polling is free: the GitHub API feeds commit diffs directly; news is corroboration only, never the primary signal.
2. **Detect** — typed commit detectors are the signal gate, domain-scoped: `[markets]` runs the consensus/security set (`emergency_patch`, `security_critical_patch`, `silent_merge`, …); `[research]` runs `method_fix` and `results_rewrite`.
3. **Score** — an LLM agent evaluates the signal against a versioned rubric (v4 for `[markets]`, v6 for `[research]`). Research scoring corroborates against the literature (Firecrawl research index, Paperclip when available) and emits `alert`/`investigate`/`none` plus a list of affected claims. Outputs conviction (0–100), thesis, action, confidence band.
4. **Gate** — conviction ≥ 70 (A-tier repos) to trade or commit a science alert; unknown/B-tier code repos trade at a stricter ≥ 80 until the responsiveness sweep confirms them. Sub-threshold scores persist as the public reasoning archive but produce no trade or broadcast. Science broadcasts fail closed if HCS anchoring fails.
5. **Commit** — `[markets]`: open a tracked position in the recommended direction (gated behind a double kill switch, paper fallback). `[research]`: no trade — the commitment is the HCS-anchored alert itself. Public research alerts are broadcast only after the HCS anchor succeeds.
6. **Track** — `[markets]`: price snapshots at T+1h/1d/7d drive "call CORRECT/WRONG" verdicts. `[research]`: each alert is graded against a dated event in the scientific record (retraction/correction/disclosure) with a lead-time in days. Drives the scorecard (`?domain=research` for the integrity card).
7. **Replay** — the same engine runs over any repo's history (`/backtest/replay`) for case studies and leak-scans. `GET /backtest/responsiveness` sweeps the commit-level watchlist and ranks repos by historical commit→price responsiveness.

No human input in detection or scoring; scientific event matching is explicitly adjudicated before it counts as a confirmed outcome. See [`docs/AGENT_ARCHITECTURE.md`](./docs/AGENT_ARCHITECTURE.md) for the full design decisions, [`docs/RUNBOOK.md`](./docs/RUNBOOK.md) for the operator runbook, and [`docs/CALIBRATION.md`](./docs/CALIBRATION.md) for the per-knob empirical rationale.

## Stack

| Layer          | Choice                                                                                                     |
| -------------- | ---------------------------------------------------------------------------------------------------------- |
| API            | Express 5 + TypeScript (Node 20, ESM)                                                                      |
| DB             | PostgreSQL 14                                                                                              |
| Agent          | Qwen3.8 chain: HF free endpoint (keyless) → TokenRouter fallback · rubric v4 `[markets]` / v6 `[research]` |
| Market data    | CoinMarketCap Pro via spot price hub · CoinGecko historical (+ x402 fallback)                              |
| News + macro   | SoSoValue On-Chain Finance API                                                                             |
| Notarize       | Hedera HCS + Arbitrum SignalRegistry                                                                       |
| Trading (AMM)  | PancakeSwap V2 on BSC                                                                                      |
| Trading (CLOB) | SoDEX orderbook on ValueChain                                                                              |
| Broadcast      | Telegram public channel                                                                                    |
| Frontend       | Next.js 16 + Tailwind                                                                                      |
| **Payments**   | **x402-over-Hedera (`exact-hedera` scheme) — pay-per-signal in HBAR**                                      |

## x402-over-Hedera — pay-per-signal autonomous commerce

LENITNES signals are notarized on Hedera HCS — and now they're also **sold per-query through x402**. An autonomous agent pays 0.25–0.50 HBAR per call to read the signal feed or scorecard; each payment settles on Hedera testnet as a real HBAR transfer and is notarized to HCS (two on-chain artifacts per purchase).

- **Merchant**: `GET /paid/feed` (0.25 HBAR), `GET /paid/scorecard` (0.50 HBAR), `GET /paid/signals/:id` (0.50 HBAR)
- **Self-facilitator**: verify (decode signed TransferTransaction, validate payer/payee/amount/memo/asset) + settle (submit on testnet, confirm SUCCESS, notarize receipt to HCS)
- **x402 V2 conformance**: `PAYMENT-REQUIRED` / `PAYMENT-SIGNATURE` / `PAYMENT-RESPONSE` headers via `@x402/core/http`; custom `exact-hedera` scheme under CAIP-2 `hedera:testnet`
- **Public audit**: `GET /payments` shows every settled micropayment with both HashScan links

See [`docs/X402_HEDERA_SUBMISSION.md`](./docs/X402_HEDERA_SUBMISSION.md) for the full architecture, HashScan links, and run steps. The next layer — extending LENITNES from a single intelligence provider into an **economic exchange for machine intelligence on Hedera**, where agents publish timestamped signals, expose verifiable performance histories, and buy intelligence autonomously in HBAR — is scoped in [`docs/AGENTIC_MARKETS.md`](./docs/AGENTIC_MARKETS.md).

## Getting started (local)

```bash
# 1. Install
npm install --legacy-peer-deps

# 2. Configure
cp .env.example .env
# Required: JWT_SECRET, ENCRYPTION_KEY, WEBHOOK_SECRET (32-byte hex each)
# Required: DATABASE_URL (live LLM runs keyless by default; set MOCK_AGENT=1 for deterministic tests, TOKENROUTER_API_KEY for the fallback provider)
# Optional: SOSO_VALUE_API_KEY (news + macro feeds), SODEX_* (orderbook execution)

# 3. Migrate + seed
createdb lenitnes
psql -d lenitnes -f db/schema.sql
psql -d lenitnes -f db/migrations/003_pivot.sql
psql -d lenitnes -f db/migrations/004_signal_asset.sql
psql -d lenitnes -f db/migrations/008_science_domain.sql
psql -d lenitnes -f db/migrations/009_agent_scores_science.sql
psql -d lenitnes -f db/seed/watchlist.sql
psql -d lenitnes -f db/seed/watchlist_science.sql
psql -d lenitnes -f db/seed/treasury_wallets.sql

# 4. Run
npm run dev:api    # API on :4000
npm run dev:web    # Web on :3000
```

Visit `http://localhost:3000/scorecard` to see the track record.

## Documentation

- [`docs/ROADMAP.md`](./docs/ROADMAP.md) — what's built vs. demo, and what the enterprise leak-scan direction needs to become a real product
- [`docs/AGENT_ARCHITECTURE.md`](./docs/AGENT_ARCHITECTURE.md) — frozen design decisions: where the agent sits, what it adds, how the gates interact
- [`docs/RUNBOOK.md`](./docs/RUNBOOK.md) — operator runbook: preflight checks, first-live-trade dry run, emergency exit
- [`docs/CALIBRATION.md`](./docs/CALIBRATION.md) — per-knob empirical rationale + change log
- [`DEPLOYMENT.md`](./DEPLOYMENT.md) — testnet deploy guide (Arbitrum + BSC)
- [`openapi.yaml`](./openapi.yaml) — full REST API spec (30 paths)
- [`docs/HACKATHON_CUT.md`](./docs/HACKATHON_CUT.md) — BNB Hack + Lepton Agents Hackathon notes
- [`docs/RAGENT_PIVOT.md`](./docs/RAGENT_PIVOT.md) — re:AGENT Hackathon (Aug 15–16): LENITNES[research] vertical, Track A
- [`docs/AGENTIC_MARKETS.md`](./docs/AGENTIC_MARKETS.md) — the exchange direction: agents trading notarized intelligence; ETHGlobal Agentic Markets scope + continuity boundary

## License

MIT.
