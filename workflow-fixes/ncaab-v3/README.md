# NCAAB v3: men's college basketball (new sport)

A new n8n workflow, cloned from NBA v3 (same market-anchored engine, Call/Lean,
started-game guard and leak cleanup), with college settings:
- **SD 11**, default total **145**, Kalshi blended at **≥10k** contracts.
- **College-safe team matching:** both schools must match, with no nickname-only matches ("Wildcats" is Kentucky, Arizona, Villanova…). Common fan names work: UNC, Pitt, Cuse, Zags, UK, KU, K-State, MSU, OSU, FSU, UVA, VT, GW, NC Central, Miami (FL)/(OH), "Saint"/"St.", and "State"/"St.".
- **Rematches:** prefers the game on the requested date, since teams can meet twice a season.
- **Calls and bets use full team names** ("North Carolina Tar Heels 75, Duke Blue Devils 71").
- **Prompt:** college wording, no back-to-back section, and a Home Court section added.

The app side (pill, Live Odds, Bobby's Board, Live Pick, webhook `ncaab-picks`) is in the same PR.

## Install (n8n)
**0.** Back up the live NBA workflow first (don't commit backups).
1. **Duplicate** "BobbyVegas - NBA Picks" and name the copy **"BobbyVegas - NCAAB Picks"**.
2. **Webhook:** path `ncaab-picks`.
3. **Rename** "Get NBA Odds" to **"Get Odds"**. Sport key `basketball_ncaab`, markets `h2h,spreads,totals`, same Odds API credential.
4. **Rename** "Match NBA Odds" to **"Match Odds"** and paste `2-match-odds.js`.
   **Rename** "NBA Market Value" to **"Market Value"** and paste `1-market-value.js`.
   The code looks nodes up by these exact names.
5. **Bobby Vegas Analysis:** User message = `3-bobby-analysis-user-message.txt`. Model `gpt-6.1-sol`. Edit the System message only to say men's college basketball instead of NBA, if it mentions the NBA.
6. **Clean Output:** paste `4-clean-output.js`.
7. **Send Response:** set the confidence expression to read `$('Market Value')` (it was `$('NBA Market Value')`).
8. **News (Get News / Get Team News):** change the query from NBA to college basketball, e.g. `"college basketball" AND (<away> OR <home>)`, using the NewsAPI credential.
9. **Kalshi:** if the Kalshi cache has men's college basketball game markets, point "Match Kalshi Teams" at them. If it doesn't, leave Kalshi off (`kalshi_available: false`). The engine works without it.
10. **Activate** the workflow, then test 3 times on a game tonight, e.g. `{"sport":"NCAAB","teams":"Duke vs UNC","test":true}`. Expect a tier headline, full-name Call, one Lean on a pass, no leaked instructions and no `<...>` placeholders.

## Tested (Node harness, mocked inputs)
- 15/15 team-name cases: UNC, K-State/Kansas St, Pitt vs Cuse, St Mary's/Saint Mary's vs Zags, Miami vs FSU/Ohio, Miami FL, Miami (OH), MSU vs OSU, UK, St. John's vs UConn, NC State vs NC Central.
- Rematch on a later date → the later game.
- Engine verdicts, full-name calls and triggers.
- The prompt drops back-to-back and adds Home Court.
- Cleanup strips unfilled placeholders.
- Live picks: 40-minute clock (halftime = 50% left) and the college margin model.
