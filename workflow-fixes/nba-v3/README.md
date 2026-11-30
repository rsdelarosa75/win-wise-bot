# NBA v3: market-anchored picks + Call/Lean (same engine as NFL/NCAAFB)

## Why
The old NBA prompt had the AI convert odds to percentages itself and call "VALUE ON
UNDERDOG / FAVORITE" off a 5-point Kalshi gap. That's the same pattern that produced
fake NFL edges. It also used only one sportsbook, had no Call/Lean, didn't guard against
games already in progress, and runs on a model that is retiring.

v3:
- **Match NBA Odds:** finds the game on the Odds API board (nicknames OK), line-shops every book (consensus fair line, best price per side, consensus spread and total), and flags games that have tipped off.
- **NBA Market Value:** fair price = consensus devigged line, blended 50/50 with Kalshi when it has at least 20k contracts. SD 12. Tiers come from win-prob edge vs the best price. It also computes Bobby's Call (projected score) and the Lean options. Started games → STAY AWAY.
- **Prompt:** rules sit in an internal-only block, and the answer template contains only answer text. The Call and Lean lines are left out when they don't apply.
- **Clean Output:** strips any leaked instruction line or unfilled `<placeholder>` before the response.

## Install (n8n → "BobbyVegas - NBA Picks")
**0. Back up** the workflow (⋯ → Download). Don't commit the backup.

1. **Get NBA Odds:** set markets to `h2h,spreads,totals`, and use the Odds API **credential** (like NFL/NCAAFB) instead of a key in the URL.
2. **Add two Code nodes** between `Match Kalshi Teams` and `Bobby Vegas Analysis`:
   `Match Kalshi Teams` → **Match NBA Odds** (`2-match-nba-odds.js`) → **NBA Market Value** (`1-nba-market-value.js`) → `Bobby Vegas Analysis`.
   Node names must match exactly; the code looks them up by name.
3. **Bobby Vegas Analysis:** replace the **User** message with `3-bobby-analysis-user-message.txt`. Keep the System message. Switch the model off `gpt-5`/`gpt-4` (see the model note below).
4. **Add a Code node** **Clean Output** (`4-clean-output.js`) between `Bobby Vegas Analysis` and `Send Response`.
5. **Send Response:** replace the hard-coded `"confidence": "High"` with
   `"confidence": {{ JSON.stringify(({'STRONG EDGE':'High','EDGE DETECTED':'Medium'})[$('NBA Market Value').item.json.verdict_tier] || 'Low') }}`
6. Save and test:
```
curl -s -X POST https://eleven48ai.app.n8n.cloud/webhook/nba-picks \
  -H "Content-Type: application/json" \
  -d '{"sport":"NBA","teams":"Los Angeles Clippers vs Golden State Warriors","test":true}'
```
Run it 3 times on an upcoming game and once on a game in progress. Expect:
- Upcoming game: a tier headline, one `BOBBY'S CALL` line, one `BOBBY'S LEAN` line (on a pass), and "Becomes a play at".
- Game in progress: STAY AWAY with no Call or Lean.
- No leaked instruction text and no `<...>` placeholders, in either case.

## Model
`gpt-5` shuts down **Dec 11, 2026**. OpenAI's replacements are `gpt-6.1-sol` (for gpt-5) and `gpt-6.1-terra` (for gpt-5-mini). The math is all in code now, so try `gpt-6.1-terra` first and compare a few write-ups.

## Tested (Node harness, mocked n8n inputs)
- Books agree → NO EDGE, with Call "Warriors 116, Clippers 113", 2 lean options and triggers.
- Odds API array either split into items or kept as one item → matched; "LA Clippers" / "Clippers" nicknames → matched.
- One book off-market (Clippers +175 at Bovada vs ~+150) → SLIGHT VALUE at that book.
- Liquid Kalshi likes the Warriors → value on the Warriors, with the **same result whichever side Kalshi lists as "yes"**.
- Thin Kalshi (900 contracts) → ignored.
- Tipped off → STAY AWAY, no Call or Lean. Game not on the board → STAY AWAY.
- Clean Output removes leaked instruction lines and unfilled placeholders.
