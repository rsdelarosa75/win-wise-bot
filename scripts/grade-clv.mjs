// Grades closing line value for saved picks (Tracker) and board plays (board_alerts)
// once their games start. No Odds API credits: it only reads game_lines.
// Runs after each line snapshot (.github/workflows/snapshot-lines.yml).
import { parseBet, matchGame, gradeBet, implied } from './lib/clv.mjs';
import { shinHome } from './lib/board-pricing.mjs';

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://mocdziwqxbvjibylqxoz.supabase.co';
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SERVICE_KEY) { console.error('Missing SUPABASE_SERVICE_ROLE_KEY secret.'); process.exit(1); }

const sb = async (path, init = {}) => {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  if (!res.ok) throw new Error(`${init.method || 'GET'} ${path.split('?')[0]} -> ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
};
const patch = (table, filter, body) => sb(`${table}?${filter}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(body) });

const now = Date.now();
const since = new Date(now - 21 * 864e5).toISOString();

// ---- saved picks ----
const picks = await sb(`saved_picks?select=id,teams,sport,pick,bet_type,created_at,clv_status&created_at=gte.${since}&or=(clv_status.is.null,clv_status.eq.pending)&limit=1000`);
const sports = [...new Set(picks.map(p => p.sport).filter(Boolean))];
const linesBySport = {};
for (const s of sports) {
  linesBySport[s] = await sb(`game_lines?select=*&sport=eq.${encodeURIComponent(s)}&commence_time=gte.${since}&limit=5000`);
}

const tally = { graded: 0, pending: 0, unmatched: 0, na: 0, no_close: 0 };
for (const p of picks) {
  const bet = parseBet(p.pick);
  if (!bet || !p.sport || !linesBySport[p.sport]) { await patch('saved_picks', `id=eq.${p.id}`, { clv_status: 'n/a', clv_graded_at: new Date().toISOString() }); tally.na++; continue; }
  const hit = matchGame(p, bet, linesBySport[p.sport]);
  if (!hit) {
    // Lines are only saved ~70 min before start, so a pick made days early can't match yet.
    const old = now - new Date(p.created_at).getTime() > 8 * 864e5;
    if (old) { await patch('saved_picks', `id=eq.${p.id}`, { clv_status: 'unmatched', clv_graded_at: new Date().toISOString() }); tally.unmatched++; }
    else if (p.clv_status !== 'pending') { await patch('saved_picks', `id=eq.${p.id}`, { clv_status: 'pending' }); tally.pending++; }
    else tally.pending++;
    continue;
  }
  const g = hit.game;
  const base = { game_id: g.game_id, clv_market: bet.market, clv_side: bet.side, clv_line: bet.line, clv_price: bet.price, clv_price_assumed: bet.priceAssumed };
  if (new Date(g.commence_time).getTime() > now) { if (p.clv_status !== 'pending') await patch('saved_picks', `id=eq.${p.id}`, { ...base, clv_status: 'pending' }); tally.pending++; continue; }
  const r = gradeBet(p.sport, bet, g, hit.isHome);
  await patch('saved_picks', `id=eq.${p.id}`, r
    ? { ...base, ...r, clv_status: 'graded', clv_graded_at: new Date().toISOString() }
    : { ...base, clv_status: 'no_close', clv_graded_at: new Date().toISOString() });
  r ? tally.graded++ : tally.no_close++;
}
console.log(`saved_picks: ${picks.length} checked`, tally);

// ---- board plays (engine-wide CLV, moneylines) ----
const alerts = await sb(`board_alerts?select=id,game_id,sport,home_team,side,price&clv_pts=is.null&commence_time=lt.${new Date(now).toISOString()}&commence_time=gte.${since}&limit=1000`);
let ag = 0;
if (alerts.length) {
  const ids = [...new Set(alerts.map(a => a.game_id))].map(id => `"${id}"`).join(',');
  const lines = await sb(`game_lines?select=game_id,close_fair_home,home_ml,away_ml&game_id=in.(${ids})`);
  const byId = Object.fromEntries(lines.map(l => [l.game_id, l]));
  for (const a of alerts) {
    const l = byId[a.game_id];
    if (!l || a.price == null) continue;
    let fh = l.close_fair_home;
    if (fh == null && l.home_ml != null && l.away_ml != null) fh = shinHome(implied(l.home_ml), implied(l.away_ml));
    if (fh == null) continue;
    const pSide = a.side === a.home_team ? fh : 1 - fh;
    await patch('board_alerts', `id=eq.${a.id}`, {
      close_fair: Math.round(pSide * 10000) / 100,
      clv_pts: Math.round((pSide - implied(a.price)) * 10000) / 100,
      clv_graded_at: new Date().toISOString(),
    });
    ag++;
  }
}
console.log(`board_alerts: ${ag} of ${alerts.length} graded`);
