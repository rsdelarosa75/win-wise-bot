# Closing line value (CLV)

**What it is.** For every saved pick and every Bobby's Board play: was your price better than the market's final price before the game?
`clv_pts` = closing fair probability of your bet at your line − the break-even of your price, in win-prob points.
- It's the same unit as the engine's edge, so you can compare Bobby's predicted edge with what the close says.
- Positive = you beat the close. A line at the closing number at −110 is about −2.4, because of the juice.

**Why.** Wins and losses need thousands of bets to separate skill from luck. Average CLV needs a few hundred, and it's the standard every serious source uses (Pinnacle, Buchdahl, Miller/Davidow).

**How it works**
- `scripts/snapshot-lines.mjs` (every 15 min) saves each game's consensus 70 minutes before start:
  - Shin-devigged moneyline.
  - Median spread and total.
  - Devigged prices at those lines.
  The last save before start is the close.
- `scripts/grade-clv.mjs` runs right after it. It:
  - Parses each saved pick (`TEAM ML +150`, `TEAM -1.5 (+100)`, `OVER 145.5 (-110)`).
  - Finds the game.
  - Grades the pick once the game starts.
- Spreads and totals off the closing number are shifted on a normal curve (football and basketball). NHL and MLB lines are graded only at the closing number.
- Board plays (`board_alerts`) get graded too. That's engine-wide CLV, not just what you saved.
- The Tracker shows average CLV, "beat the close X of Y", and a CLV chip on each pick.

**Limits**
- Old spread picks saved without a price assume −110 (flagged `clv_price_assumed`).
- Lines are snapshotted only for games starting within 70 minutes, so a pick stays "pending" until then.
- Picks that never match a game are marked `unmatched` after 8 days.
