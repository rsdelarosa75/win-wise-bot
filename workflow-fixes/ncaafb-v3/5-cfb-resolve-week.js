// ===== CFB Resolve Week (v3.1) — regular season AND postseason.
// Picks the CFBD calendar week that contains the user's targetDate (or now) and
// returns its seasonType, so bowls and College Football Playoff games resolve.
// v3 only looked at regular-season weeks and fetched seasonType=regular, so every
// bowl/CFP game (e.g. Indiana at BYU, CFP first round, Dec 18) failed as a
// "data mismatch".
const weeks = $input.all().map(i => i.json).filter(w => w && (w.week != null));
let ref = Date.now();
try {
  const td = (($('Webhook').first().json.body || {}).targetDate || '').slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(td)) ref = new Date(td + 'T18:00:00Z').getTime();
} catch (e) {}
const parse = s => (s ? new Date(s).getTime() : null);
const startOf = w => parse(w.startDate || w.firstGameStart);
const endOf = w => parse(w.endDate || w.lastGameStart);
const typeOf = w => (w.seasonType || w.season_type || 'regular');
const DAY = 86400000;

// Only the game seasons we price (skip spring/allstar entries).
const pool = weeks.filter(w => ['regular', 'postseason'].includes(typeOf(w)));

// 1) a week whose window contains the date (pad the end by a day: lastGameStart is a kickoff time)
let chosen = pool.find(w => { const s = startOf(w), e = endOf(w); return s !== null && e !== null && ref >= s && ref <= e + DAY; });
// 2) the next week starting within 10 days (gap between championship week and bowls)
if (!chosen) {
  const next = pool.filter(w => { const s = startOf(w); return s !== null && s > ref && s - ref <= 10 * DAY; })
                   .sort((a, b) => startOf(a) - startOf(b));
  chosen = next[0];
}
// 3) otherwise the most recent week that started
if (!chosen) {
  const started = pool.filter(w => { const s = startOf(w); return s !== null && s <= ref; })
                      .sort((a, b) => startOf(a) - startOf(b));
  chosen = started[started.length - 1];
}
if (!chosen) chosen = pool[0] || { week: 1, seasonType: 'regular' };

const refDate = new Date(ref);
const seasonGuess = refDate.getUTCMonth() < 7 ? refDate.getUTCFullYear() - 1 : refDate.getUTCFullYear(); // Jan-Jul belong to last season
const year = chosen.season ? parseInt(chosen.season, 10) : seasonGuess;
const seasonType = typeOf(chosen);

return [{ json: { year, week: chosen.week || 1, seasonType, weekNote: 'Resolved ' + seasonType + ' week ' + (chosen.week || 1) } }];
