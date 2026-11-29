# NCAAFB v3: market-anchored picks (removes the built-in underdog rule)

## Why
v2 had no pricing engine. The AI estimated its own probabilities from records, and
its Kalshi rule (STEP 5) said: "when the gap is 5–10 points, default to the
**UNDERDOG ON THE SPREAD**", even when Kalshi showed the *favorite* was underpriced.
The odds step also read only the first sportsbook.

v3 uses the same engine as NFL v3 (`workflow-fixes/nfl-v3`):
- The fair price is the consensus devigged line across **all** books, blended 50/50 with liquid Kalshi (SD = 16 for college).
- Edges come only from line shopping (one book beats the consensus) or a liquid Kalshi disagreement, in either direction.
- The tier, pick and confidence are set in code. The AI explains them and can't change them.

Expect most games to be NO EDGE. College lines are softer than NFL lines, so line-shopping edges should show up more often.

## Install (n8n → "Bobby Vegas NCAAFB Picks v2")
**0. Back up:** `⋯` → **Download**. Don't commit the backup; it holds API keys.

1. **Add a new Code node** named exactly **`CFB Market Value`**. Paste in `1-cfb-market-value.js`.
2. **Rewire:** `CFB Mismatch?` *false* output → **CFB Market Value** → **Bobby Vegas Analysis**.
   This replaces the direct `CFB Mismatch?` (false) → `Bobby Vegas Analysis` link.
3. **Match CFB Odds:** replace its code with `2-match-cfb-odds.js`.
4. **Bobby Vegas Analysis:** replace the **User** message (starts `=={{`) with `3-bobby-analysis-user-message.txt`. Leave the System message alone.
5. Save, then test:
```
curl -s -X POST https://eleven48ai.app.n8n.cloud/webhook/ncaafb-picks \
  -H "Content-Type: application/json" \
  -d '{"sport":"NCAAFB","teams":"Kennesaw State Owls vs Western Kentucky Hilltoppers","test":true}'
```
The output should start with the verdict headline, include `BOBBY'S PICK`, `CONFIDENCE`,
`FAIR PRICE` and "Becomes a play at", and contain no "UNDERDOG ON THE SPREAD" logic.

## Tested (Node harness, mocked n8n inputs)
- All books agree → NO EDGE with line triggers.
- One book off-market (Owls +520 vs about +420) → EDGE DETECTED at that book.
- Liquid Kalshi rates the **favorite** higher than the books → the edge goes to the **favorite** (v2 would have picked the dog).
