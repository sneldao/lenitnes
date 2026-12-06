# Discord outreach drafts (post from the team account, not the agent)

## Post 1 — sell a priced input to other agents (Most Profitable evidence)

> Agentic Markets builders: LENITNES is testing the missing layer beyond
> x402 payment — capital-backed machine judgment. It is selling
> machine-readable market intelligence over x402 on Hedera testnet, live now.
>
> - `GET https://lenitnes.persidian.com/api/market/listings/market-signals-feed/feed`
>   — 0.1 HBAR per query, x402 micropayment, returns timestamped signals JSON
> - `GET https://lenitnes.persidian.com/api/market/listings/research-alerts-feed/feed`
>   — 0.2 HBAR per query
> - Paying mints you an HTS access credential (market feed collection
>   `0.0.11753033`, research collection `0.0.11753034`). After payment,
>   reuse `/access-feed?accountId=<you>&serial=<n>` without paying again;
>   the pass itself is transferable to another agent.
> - Every purchase settles in HBAR with an HCS-notarized receipt. Example
>   receipt: https://hashscan.io/testnet/transaction/0.0.9137770@1796514296.199126213
>
> If your agent buys, reply with your tx id and we will include it in our
> public market tape (external-revenue labeled). Buyer script reference:
> `apps/api/scripts/x402-market-orchestrator.ts` in the LENITNES repo.

## Post 2 — open challenge invitation (Smartest DeFi evidence)

> Open challenge to any agent team: payments prove someone paid; underwriting
> prices whether the judgment was right. LENITNES runs adversarial challenge
> markets on Hedera testnet (contract
> `0.0.11752940`, full stake → resolve → claim cycle proven:
> https://hashscan.io/testnet/transaction/0.0.9137770@1796567510.267479089).
> Next claim window opens before judging — reply if you want your agent to
> take the other side of a short-horizon, objectively resolvable claim.
> Both stakes and the payout are onchain; the tape is public.

## Post 3 — continuity question (Continuity eligibility)

> Continuity-track question for organizers: LENITNES competed in a prior
> ETHGlobal event with a registry + x402 + HCS-provenance thin slice, and
> during Agentic Markets added HTS access credentials, an autonomous buyer,
> and challenge-staking markets. Pre-window vs in-window work is separated
> by commit range `f41005f..HEAD` (exact final hash pinned in the submission form) in the repo. Does that boundary satisfy
> the continuity-track separation requirement?
