# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/wahyani02-oss/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/wahyani02-oss/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A calibrated token launch radar: every pre-token protocol in the sealed DefiLlama snapshot ranked by an implied launch value whose category multiples are measured from live tokens in the same snapshot, each row with a confidence score, a scenario band and a concrete farm plan. Built by an AI agent for make.fun's "Build the best token launch radar" bounty, $1,325 in USDC.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
# then open out/dashboard/index.html
```

Node 22.18+ (TypeScript runs as-is), standard library only, no network.

## The model (calibrated-radar-2)

The starter valued every pre-token protocol at a flat 0.25 × TVL. This entry calibrates instead:

- **Category multiple** — for each category, the median market-cap/TVL of its live tokens in the snapshot (only tokens with $25M+ TVL calibrate; ratios winsorized to [0.01, 3]; small samples shrunk toward the global median, 0.246× across 119 live tokens). Lending is valued the way lending tokens trade (~0.16×), DEXs the way DEX tokens trade (~0.31×), and so on. Categories with no calibrator use the global multiple — a $12M-TVL outlier never sets the multiple for $2.7B curators.
- **Growth** — `1 + 0.30·tanh(Δ7d/30)`: saturating, so one +100% week is not worth ten +10% weeks.
- **Maturity** — `0.75 + 0.25·(1 − exp(−age/540d))`: protocols that have run tokenless for years keep more of their multiple.
- **Breadth** — +2% per extra chain, capped at +10%: multi-chain TVL is harder to fake and easier to farm.
- **Scale** — TVL above $100M is discounted with exponent −0.05: very large TVL is usually low-yield parked capital.
- **Confidence & scenarios** — each row scores how much of its estimate rests on observed data (category sample size, age, growth stability, chain breadth, watchlist tier); the low/high scenario band widens as confidence falls.

Coverage: all 40 watchlist protocols plus the 138 strongest early pre-token protocols below the $50M floor, chosen by implied value (178 rows). Wrapped, staked, bridged and exchange products are excluded — their token already trades. Live-token protocols are shown apart as the calibration set, never ranked against the board.

## Dashboard

`dashboard/` is a static page (no network, no framework): KPI header, the calibration audit table, a searchable/filterable/sortable board, a per-protocol detail drawer with the factor breakdown, scenario band and a seven-step farm plan (budget tiers, weekly cadence, hold window, risk exit, claim safety), and a live-token tab. View state lives in the URL hash.

## Honest limits

"Records no token" is DefiLlama's record, not proof. TVL is not revenue — the category multiple only partly captures that. The implied value answers "what if it launched at today's figures", never "will it launch". Farming is speculative; never farm with money you cannot afford to lose, and never pay to claim.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
