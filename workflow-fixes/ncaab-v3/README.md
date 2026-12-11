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
9. **Kalshi:** see *Kalshi for NCAAB* below. Until that is installed, Kalshi stays off (`kalshi_available: false`) and the engine still works.
10. **Activate** the workflow, then test 3 times on a game tonight, e.g. `{"sport":"NCAAB","teams":"Duke vs UNC","test":true}`. Expect a tier headline, full-name Call, one Lean on a pass, no leaked instructions and no `<...>` placeholders.

## Tested (Node harness, mocked inputs)
- 15/15 team-name cases: UNC, K-State/Kansas St, Pitt vs Cuse, St Mary's/Saint Mary's vs Zags, Miami vs FSU/Ohio, Miami FL, Miami (OH), MSU vs OSU, UK, St. John's vs UConn, NC State vs NC Central.
- Rematch on a later date → the later game.
- Engine verdicts, full-name calls and triggers.
- The prompt drops back-to-back and adds Home Court.
- Cleanup strips unfilled placeholders.
- Live picks: 40-minute clock (halftime = 50% left) and the college margin model.

## Kalshi for NCAAB (v3.1)
**Cache job ("Kalshi Odds Cache Refresh"):**
- Add **Get Kalshi NCAAB**: GET `https://external-api.kalshi.com/trade-api/v2/markets?status=open&limit=1000&series_ticker=<MEN'S CBB GAME SERIES>`.
  - Look the series up on Kalshi's API first. `KXNCAABBGAME` is college **baseball**. Don't use a women's series either.
  - About 350 teams play, so add `max_close_ts` (now + 4 days) or paginate with `cursor`.
- Add **Save NCAAB to Cache**: same as Save NBA, with `sport: 'NCAAB'`.

**NCAAB workflow:**
- "Match Kalshi Teams" = `5-match-kalshi-teams.js`.
- "Market Value" = the updated `1-market-value.js`.

**How the matcher stays safe for college teams:**
- Both teams must match the same Kalshi game, at full-name level or school plus mascot.
  - "Iowa" never grabs Iowa State.
  - "Miami" never grabs Miami (OH).
  - "North Carolina" never grabs NC State or A&T.
- Ties on close time are skipped as ambiguous.
- When the same pair plays twice, it uses the meeting on the requested date.
- Home/away comes from the team-pairing match itself (against the Odds API's away/home strings), not from Kalshi's title text -- real titles are just `"<Team> wins"`, not `"<Away> at <Home>"`. `yes_is_home` is set directly from that pairing, so it's always a real boolean, never null.

**Tested:**
- 12/12 match cases. Unclear matches return no match, so Kalshi stays off for that game.
- Two meetings in one season: each date picks the right game and real home team.
- Iowa St @ Iowa end to end: fair home 41%, not flipped.
