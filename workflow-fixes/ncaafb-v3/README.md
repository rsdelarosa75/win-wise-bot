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

## v3.1: bowls and College Football Playoff games (postseason fix)
**Bug:** `CFB Resolve Week` only looked at regular-season weeks, and `CFBD Get Games` hard-coded
`seasonType=regular`. Every bowl and CFP game, e.g. Indiana at BYU (CFP first round,
Dec 18), came back "DATA MISMATCH: no CFBD team matched". `CFBD Get Calendar` and
`CFBD Get Records` also hard-code `year=2026`, which breaks next season.

**Install:**
1. **CFB Resolve Week:** replace its code with `5-cfb-resolve-week.js`. It now outputs `seasonType` as well.
2. **CFBD Get Games** URL:
   `=https://api.collegefootballdata.com/games?year={{ $('CFB Resolve Week').first().json.year }}&week={{ $('CFB Resolve Week').first().json.week }}&seasonType={{ $('CFB Resolve Week').first().json.seasonType }}&classification=fbs`
3. **CFBD Get Calendar** and **CFBD Get Records**: replace `year=2026` with the season expression below. January games belong to the previous season.
   `year={{ (() => { const td = (($('Webhook').first().json.body || {}).targetDate || '').slice(0, 10); const d = /^\d{4}-\d{2}-\d{2}$/.test(td) ? new Date(td + 'T18:00:00Z') : new Date(); return d.getUTCMonth() < 7 ? d.getUTCFullYear() - 1 : d.getUTCFullYear(); })() }}`
4. Test: `{"sport":"NCAAFB","teams":"Indiana vs BYU","targetDate":"2026-12-18","test":true}`. Expect a real verdict with Call and Lean, not DATA MISMATCH. Also re-test one regular-season date to confirm it still resolves.

**Tested:** the resolver against a CFBD-style calendar. Dec 18, Dec 31 and Jan 19 resolve to postseason week 1, season 2026. Dec 12 resolves to regular week 15, Oct 10 to regular week 7, Aug 25 to regular week 1.
