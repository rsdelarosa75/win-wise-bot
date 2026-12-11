# NHL v3: market-anchored picks + Call/Lean (same engine as NFL/NCAAFB/NBA/NCAAB)

## Why
The old NHL workflow had the AI (GPT-4) read raw odds and pick a side itself, which is how the
underdog bias crept in on other sports. It used one sportsbook and had no started-game guard.

v3:
- **Match NHL Odds:** finds the game (nicknames OK), line-shops every book, and gets the consensus moneyline (Shin devig), puck line and total. It also devigs the books' own puck line at the consensus line, and flags games that have started.
- **NHL Market Value:**
  - Fair price = consensus moneyline, blended 50/50 with Kalshi at 10k+ contracts.
  - Puck line priced from the market's own devigged puck line. A Poisson goals model only moves it when Kalshi shifts the price, or when a book posts a different line.
  - Tiers come from win-prob edge vs the best price. Longshot guard (+400 or longer needs EDGE). Started games → STAY AWAY.
  - Bobby's Call = a Poisson split of the consensus total, in whole goals, with expected goals in the breakdown.
  - Lean options = both puck lines and both moneylines at their best prices.
- **Prompt:** rules sit in an internal-only block. It adds probable goalies from the ESPN scoreboard and a GOALIES section. A goalie change confirmed after the line was posted is the main allowed reason to argue a downgrade.
- **Clean Output:** strips leaked instruction lines or unfilled `<placeholders>`.

## Install (n8n → "Bobby Vegas NHL Picks")
**0. Back up** the workflow (⋯ → Download). Don't commit the backup.

1. **Get NHL Odds:** set markets to `h2h,spreads,totals`. Use the Odds API **credential** instead of a key in the URL.
2. **Add two Code nodes** between `Match Kalshi Teams` and `Bobby Vegas Analysis`:
   `Match Kalshi Teams` → **Match NHL Odds** (`2-match-nhl-odds.js`) → **NHL Market Value** (`1-nhl-market-value.js`) → `Bobby Vegas Analysis`.
   Node names must match exactly; the code looks them up by name.
3. **Bobby Vegas Analysis:**
   - User message = `3-bobby-analysis-user-message.txt`.
   - Model `gpt-6.1-sol` (it's on GPT-4 now).
   - Keep the System message, but delete any "always give a clear recommendation" wording. A pass is a valid answer.
4. **Add a Code node** **Clean Output** (`4-clean-output.js`) between `Bobby Vegas Analysis` and `Respond to Webhook`.
5. **Respond to Webhook:** body = `{{ $('Clean Output').item.json.message.content }}`. It currently reads the analysis node directly.
6. Save and test:
```
curl -s -X POST https://eleven48ai.app.n8n.cloud/webhook/nhl-picks \
  -H "Content-Type: application/json" \
  -d '{"sport":"NHL","teams":"Oilers vs Panthers","test":true}'
```
Expect:
- A tier headline, a `BOBBY'S CALL` line, a `BOBBY'S LEAN` line on a pass, "Becomes a play at", and a GOALIES section.
- A game in progress → STAY AWAY with no Call or Lean.
- No leaked instructions and no `<...>` placeholders.

## Tested (Node harness, mocked n8n inputs) — 15/15
- Books agree → NO EDGE. Puck line cover matches the market's devigged puck line (33.6%). Call "Florida Panthers 4, Edmonton Oilers 3". Four lean options.
- One book off-market on the dog (+150 vs ~+130) → SLIGHT VALUE at that book.
- One book with a generous puck line (-1.5 +215 vs ~+180) → SLIGHT VALUE on the puck line, with its price in the headline.
- Liquid Kalshi moves the fair price, with the same result whichever side Kalshi lists as "yes". Thin Kalshi is ignored.
- Started → STAY AWAY. Not on the board → STAY AWAY.
- The prompt carries probable goalies and NHL wording. Clean Output strips leaks and placeholders.
- The CLV grader parses the NHL headline.
