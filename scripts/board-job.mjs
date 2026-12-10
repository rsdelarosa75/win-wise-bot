// Bobby's Board: prices every game in the next HORIZON_H hours across all
// books and writes
//   game_board   - verdict, projected score, best prices, triggers (app home screen)
//   board_alerts - one row the first time a side becomes a play (watchlist alerts)
//   game_lines   - pregame consensus line (live picks' pregame anchor)
// Run hourly by .github/workflows/board.yml.
//
// Credits: /events is free; /odds is called once per in-season sport per run.
// Cost per call = markets (3) x regions. Default regions 'us' -> 3 credits.
// Set ODDS_REGIONS=us,us2 for more books (6 credits per call).
import { priceEvent, isPlay, toAmerican } from './lib/board-pricing.mjs';

const ODDS_API_KEY = process.env.ODDS_API_KEY;
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://mocdziwqxbvjibylqxoz.supabase.co';
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const REGIONS = process.env.ODDS_REGIONS || 'us';
const HORIZON_H = parseInt(process.env.BOARD_HORIZON_H || '36', 10);
const SPORTS = {
  NFL: 'americanfootball_nfl', NCAAFB: 'americanfootball_ncaaf', NBA: 'basketball_nba',
  NCAAB: 'basketball_ncaab', WNBA: 'basketball_wnba', NHL: 'icehockey_nhl', MLB: 'baseball_mlb',
};
if (!ODDS_API_KEY || !SERVICE_KEY) { console.error('Missing ODDS_API_KEY or SUPABASE_SERVICE_ROLE_KEY secret.'); process.exit(1); }

const odds = (path, params) => fetch(`https://api.the-odds-api.com/v4/sports/${path}?` + new URLSearchParams({ apiKey: ODDS_API_KEY, ...params }));
const sb = (path, init = {}) => fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
  ...init, headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
});
const isoNoMs = d => new Date(d).toISOString().replace(/\.\d{3}Z$/, 'Z');
async function must(res, what) { if (!res.ok) throw new Error(`${what}: HTTP ${res.status} ${await res.text()}`); return res; }

const now = Date.now(), until = now + HORIZON_H * 3600 * 1000;
const rows = [];
for (const [sport, key] of Object.entries(SPORTS)) {
  const evRes = await odds(`${key}/events`, {});
  if (!evRes.ok) { console.warn(`${sport}: events HTTP ${evRes.status}`); continue; }
  const upcoming = (await evRes.json()).filter(e => { const t = new Date(e.commence_time).getTime(); return t > now && t <= until; });
  if (!upcoming.length) { console.log(`${sport}: no games in ${HORIZON_H}h`); continue; }
  const oRes = await odds(`${key}/odds`, {
    regions: REGIONS, markets: 'h2h,spreads,totals', oddsFormat: 'american', dateFormat: 'iso',
    commenceTimeFrom: isoNoMs(now), commenceTimeTo: isoNoMs(until),
  });
  if (!oRes.ok) { console.warn(`${sport}: odds HTTP ${oRes.status}`); continue; }
  const events = await oRes.json();
  const priced = events.map(ev => priceEvent(sport, ev));
  rows.push(...priced);
  const plays = priced.filter(r => isPlay(r.verdict)).length, watch = priced.filter(r => r.watch).length;
  console.log(`${sport}: ${priced.length} games · ${plays} plays · ${watch} watch · credits used ${oRes.headers.get('x-requests-used')} / remaining ${oRes.headers.get('x-requests-remaining')}`);
}
if (!rows.length) { console.log('Nothing to write.'); process.exit(0); }

// 1) board
const stamp = new Date().toISOString();
await must(await sb('game_board?on_conflict=game_id', {
  method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
  body: JSON.stringify(rows.map(r => ({ ...r, updated_at: stamp }))),
}), 'board upsert');

// 2) alerts: first time a side turns into a play (unique game_id + side)
const alerts = rows.filter(r => isPlay(r.verdict)).map(r => ({
  game_id: r.game_id, sport: r.sport, away_team: r.away_team, home_team: r.home_team, commence_time: r.commence_time,
  side: r.play_side, price: r.play_price, book: r.play_book, edge: r.play_edge, verdict: r.verdict,
  trigger_price: r.play_side === r.home_team ? r.trigger_home_ml : r.trigger_away_ml,
}));
if (alerts.length) {
  await must(await sb('board_alerts?on_conflict=game_id,side', {
    method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify(alerts),
  }), 'alerts insert');
}

// 3) pregame anchor for live picks: consensus fair line as no-vig prices
const lines = rows.filter(r => r.fair_home != null).map(r => ({
  game_id: r.game_id, sport: r.sport, away_team: r.away_team, home_team: r.home_team, commence_time: r.commence_time,
  away_ml: toAmerican(r.fair_away / 100), home_ml: toAmerican(r.fair_home / 100), total: r.consensus_total,
  book: `consensus of ${r.books_count}`, updated_at: stamp,
}));
const ids = lines.map(l => `"${l.game_id}"`).join(',');
const existing = new Set((await (await must(await sb(`game_lines?select=game_id&game_id=in.(${ids})`), 'lines read')).json()).map(x => x.game_id));
const fresh = lines.filter(l => !existing.has(l.game_id)).map(l => ({ ...l, open_away_ml: l.away_ml, open_home_ml: l.home_ml }));
const updates = lines.filter(l => existing.has(l.game_id));
for (const batch of [fresh, updates]) {
  if (!batch.length) continue;
  await must(await sb('game_lines?on_conflict=game_id', {
    method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(batch),
  }), 'lines upsert');
}

// 4) tidy: drop board rows for games that started over a day ago
await sb(`game_board?commence_time=lt.${isoNoMs(now - 24 * 3600 * 1000)}`, { method: 'DELETE' });
console.log(`Board: ${rows.length} games · ${alerts.length} plays · lines ${fresh.length} new / ${updates.length} updated.`);
