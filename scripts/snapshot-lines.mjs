// Saves pregame moneylines + totals for games starting soon into Supabase
// `game_lines`. Run every 15 min by .github/workflows/snapshot-lines.yml.
//
// Credit use: the Odds API /events list is free; /odds is only called for
// sports with a game kicking off within WINDOW_MIN, and costs 3 credits
// (h2h + spreads + totals, US region) per call. Empty responses cost nothing.
//
// Each save also stores the closing consensus (close_* columns). The last save
// before start is the closing line that scripts/grade-clv.mjs grades CLV against.
import { closingConsensus } from './lib/clv.mjs';
const ODDS_API_KEY = process.env.ODDS_API_KEY;
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://mocdziwqxbvjibylqxoz.supabase.co';
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const WINDOW_MIN = 70;
const SPORTS = {
  NFL: 'americanfootball_nfl', NCAAFB: 'americanfootball_ncaaf', NBA: 'basketball_nba',
  NCAAB: 'basketball_ncaab', WNBA: 'basketball_wnba', NHL: 'icehockey_nhl', MLB: 'baseball_mlb',
};
const PREFERRED_BOOKS = ['draftkings', 'fanduel', 'betmgm', 'williamhill_us', 'espnbet'];

if (!ODDS_API_KEY || !SERVICE_KEY) {
  console.error('Missing ODDS_API_KEY or SUPABASE_SERVICE_ROLE_KEY secret.');
  process.exit(1);
}

const odds = (path, params) =>
  fetch(`https://api.the-odds-api.com/v4/sports/${path}?` + new URLSearchParams({ apiKey: ODDS_API_KEY, ...params }));

const sb = (path, init = {}) =>
  fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });

function pickLine(ev) {
  const books = [...(ev.bookmakers || [])].sort((a, b) => {
    const ia = PREFERRED_BOOKS.indexOf(a.key), ib = PREFERRED_BOOKS.indexOf(b.key);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  let ml = null, total = null;
  for (const bm of books) {
    const h2h = bm.markets?.find(m => m.key === 'h2h');
    const away = h2h?.outcomes.find(o => o.name === ev.away_team);
    const home = h2h?.outcomes.find(o => o.name === ev.home_team);
    if (!ml && away && home) ml = { away: away.price, home: home.price, book: bm.title };
    const tot = bm.markets?.find(m => m.key === 'totals')?.outcomes.find(o => o.name === 'Over');
    if (total === null && typeof tot?.point === 'number') total = tot.point;
    if (ml && total !== null) break;
  }
  return ml ? { ...ml, total } : null;
}

const now = Date.now();
const until = now + WINDOW_MIN * 60 * 1000;
const rows = [];

for (const [sport, key] of Object.entries(SPORTS)) {
  const evRes = await odds(`${key}/events`, {});
  if (!evRes.ok) { console.warn(`${sport}: events HTTP ${evRes.status}`); continue; }
  const soon = (await evRes.json()).filter(e => {
    const t = new Date(e.commence_time).getTime();
    return t > now && t <= until;
  });
  if (soon.length === 0) { console.log(`${sport}: nothing kicking off in ${WINDOW_MIN} min`); continue; }

  const oRes = await odds(`${key}/odds`, {
    regions: 'us', markets: 'h2h,spreads,totals', oddsFormat: 'american', dateFormat: 'iso',
    eventIds: soon.map(e => e.id).join(','),
  });
  if (!oRes.ok) { console.warn(`${sport}: odds HTTP ${oRes.status}`); continue; }
  console.log(`${sport}: ${soon.length} game(s) soon · credits used ${oRes.headers.get('x-requests-used')} · remaining ${oRes.headers.get('x-requests-remaining')}`);

  for (const ev of await oRes.json()) {
    if (new Date(ev.commence_time).getTime() <= Date.now()) continue; // never save a post-kickoff line
    const line = pickLine(ev);
    if (!line) continue;
    rows.push({
      game_id: ev.id, sport, away_team: ev.away_team, home_team: ev.home_team,
      commence_time: ev.commence_time, away_ml: line.away, home_ml: line.home,
      total: line.total, book: line.book, updated_at: new Date().toISOString(),
      ...closingConsensus(ev),
    });
  }
}

if (rows.length === 0) { console.log('No lines to save.'); process.exit(0); }

// Opening line = first save; later saves only move the latest line.
const ids = rows.map(r => `"${r.game_id}"`).join(',');
const exRes = await sb(`game_lines?select=game_id&game_id=in.(${ids})`);
if (!exRes.ok) { console.error('Supabase read failed', exRes.status, await exRes.text()); process.exit(1); }
const existing = new Set((await exRes.json()).map(r => r.game_id));
const fresh = rows.filter(r => !existing.has(r.game_id)).map(r => ({ ...r, open_away_ml: r.away_ml, open_home_ml: r.home_ml }));
const updates = rows.filter(r => existing.has(r.game_id));

for (const batch of [fresh, updates]) {
  if (batch.length === 0) continue;
  const res = await sb('game_lines?on_conflict=game_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(batch),
  });
  if (!res.ok) { console.error('Supabase upsert failed', res.status, await res.text()); process.exit(1); }
}
console.log(`Saved ${rows.length} line(s): ${fresh.length} new, ${updates.length} updated.`);
