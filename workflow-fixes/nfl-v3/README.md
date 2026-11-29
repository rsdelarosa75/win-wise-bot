# NFL v3: market-anchored picks (fixes the underdog bias)

## Why
A walk-forward backtest (`node scripts/backtests/nfl-model-backtest.cjs 2026`) of
the power-rating model over 344 games (2025–26) found:

- Model margins run at **0.48× the market's**, so every "edge" pointed at the underdog (95%).
- Those edges went **68–78 ATS (46.6%)**; break-even is 52.4%.
- Average miss vs the final score: market 9.6 pts, model 10.4 pts.

v3 starts Bobby's fair price from the **market**: the consensus devigged line across
every sportsbook, blended 50/50 with Kalshi when it's liquid. Edges come only from:
1. **Line shopping:** one book's price beats the consensus, e.g. Ravens +300 at one book vs +255 everywhere else.
2. **Kalshi disagreement:** a liquid Kalshi market differs from the books.

Power ratings stay in the write-up as context only (`MODEL_WEIGHT = 0` in Market Value).
Tiers are set in code; the AI can lower a tier but never raise it.

Expect **most games to be NO EDGE**. That's the honest answer for efficient NFL lines.

## Install (n8n → "Bobby Vegas NFL Picks v2")

**0. Back up first.** In the workflow, open the `⋯` menu → **Download**. Keep the JSON.

Then replace the contents of 4 nodes. Open each node, select all (⌘A), and paste:

| # | Node | Paste this file |
|---|------|-----------------|
| 1 | **Market Value** (Code) | `1-market-value.js` |
| 2 | **Match NFL Odds** (Code) | `2-match-nfl-odds.js` |
| 3 | **Parse Footer** (Code) | `3-parse-footer.js` |
| 4 | **Bobby Vegas Analysis**, the **User** message (the one starting `=={{`) | `4-bobby-analysis-user-message.txt` |

Leave the System message alone. **Save** the workflow.

**5. Test** one game:
```
curl -s -X POST https://eleven48ai.app.n8n.cloud/webhook/nfl-picks \
  -H "Content-Type: application/json" \
  -d '{"sport":"NFL","teams":"Baltimore Ravens vs Houston Texans","targetDate":"2026-11-29","test":true}'
```
Check the result has `FAIR PRICE` (not `MODEL LINE`), no "Spread edge: X pts" factor,
and a verdict that matches the edge (usually NO EDGE with line triggers).

## Rollback
Import the JSON you downloaded in step 0, or paste the `*-v2` code back.

## Tuning (top of Market Value)
- `KALSHI_WEIGHT` (0.5): Kalshi's share of the fair price when liquid.
- `TIER` (strong 4 / edge 2 / slight 0.75): win-prob points above break-even.
- `MODEL_WEIGHT` (0): only raise this if a future backtest shows the ratings add signal.
