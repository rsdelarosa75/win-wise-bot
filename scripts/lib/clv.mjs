// Closing line value (CLV): did the price you took beat the closing market?
//
// clv_pts = (closing fair win prob of your bet at your line) - (break-even of your price), in pts.
// It is the same unit as the engine's edge, so "Bobby said +4.9, the close says +3.0" compares
// directly. Positive = you beat the close. Over a few hundred bets, average CLV is the best
// early read on whether the edges are real (W/L takes thousands of bets to say the same thing).
//
// Closing market = the last pregame snapshot in game_lines (scripts/snapshot-lines.mjs runs
// every 15 min, so it is 0-15 min before start): Shin-devigged consensus across books.

import { shinHome } from './board-pricing.mjs';

export const implied = o => (o > 0 ? 100 / (o + 100) : Math.abs(o) / (Math.abs(o) + 100));
const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// Final-margin / final-total standard deviations (points). Spread and total lines that differ
// from the closing consensus are shifted along a normal curve. NHL/MLB lines are too lumpy for
// that, so they are graded only when your line equals the closing line.
const MARGIN_SD = { NFL: 13.5, NCAAFB: 16, NBA: 12, NCAAB: 11, WNBA: 11 };
const TOTAL_SD = { NFL: 10, NCAAFB: 14, NBA: 18, NCAAB: 16, WNBA: 15 };

export function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989423 * Math.exp(-x * x / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}
export function normInv(p) {
  let lo = -8, hi = 8;
  for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; normCdf(m) < p ? (lo = m) : (hi = m); }
  return (lo + hi) / 2;
}

// ---------- closing consensus from an Odds API event (used by the snapshot job) ----------
export function closingConsensus(ev) {
  const fairs = [], homePts = [], totPts = [], books = ev.bookmakers || [];
  const spreadRows = [], totalRows = [];
  for (const b of books) {
    const m = b.markets || [];
    const h2h = m.find(x => x.key === 'h2h');
    const a = h2h?.outcomes?.find(o => o.name === ev.away_team), h = h2h?.outcomes?.find(o => o.name === ev.home_team);
    if (typeof a?.price === 'number' && typeof h?.price === 'number') fairs.push(shinHome(implied(h.price), implied(a.price)));
    const sp = m.find(x => x.key === 'spreads');
    const sh = sp?.outcomes?.find(o => o.name === ev.home_team), sa = sp?.outcomes?.find(o => o.name === ev.away_team);
    if (typeof sh?.point === 'number') { homePts.push(sh.point); if (typeof sh.price === 'number' && typeof sa?.price === 'number') spreadRows.push([sh.point, sh.price, sa.price]); }
    const t = m.find(x => x.key === 'totals');
    const ov = t?.outcomes?.find(o => o.name === 'Over'), un = t?.outcomes?.find(o => o.name === 'Under');
    if (typeof ov?.point === 'number') { totPts.push(ov.point); if (typeof ov.price === 'number' && typeof un?.price === 'number') totalRows.push([ov.point, ov.price, un.price]); }
  }
  const Ch = median(homePts), Ct = median(totPts);
  // Devig the prices of books posting exactly the consensus number.
  const atLine = (rows, line) => rows.filter(r => r[0] === line).map(r => shinHome(implied(r[1]), implied(r[2])));
  const r4 = x => (x == null ? null : Math.round(x * 10000) / 10000);
  return {
    close_fair_home: r4(median(fairs)),
    close_home_spread: Ch,
    close_home_spread_fair: Ch == null ? null : r4(median(atLine(spreadRows, Ch))),
    close_total: Ct,
    close_over_fair: Ct == null ? null : r4(median(atLine(totalRows, Ct))),
    close_books: fairs.length,
  };
}

// ---------- parse the saved bet text ----------
// "RAVENS ML +300 · Bovada" | "WYOMING COWBOYS +1.5 (+100) · BetMGM" | "TEXANS -6.5 (-110 · DraftKings)"
// "DUKE BLUE DEVILS PK (-110)" | "OVER 145.5 (-110)" | old picks without a price (spread assumed -110)
const num = s => (s == null ? null : /^(even|ev)$/i.test(s) ? 100 : parseInt(s, 10));
export function parseBet(text) {
  if (!text) return null;
  const t = text.replace(/\*\*/g, '').replace(/^[^\p{L}\p{N}]+/u, '').split(/\s+·\s+(?![^()]*\))/)[0].trim();
  let m = t.match(/^(OVER|UNDER|O|U)\s+(\d+(?:\.\d+)?)(?:\s*\(\s*([+-]\d+|even|ev)\b)?/i);
  if (m) return { market: 'total', side: /^o/i.test(m[1]) ? 'OVER' : 'UNDER', line: parseFloat(m[2]), price: num(m[3]), priceAssumed: m[3] == null };
  m = t.match(/^(.+?)\s+(?:ML|MONEYLINE)\s*\(?\s*([+-]\d+|even|ev)\b/i);
  if (m) return { market: 'moneyline', side: m[1].trim(), line: null, price: num(m[2]), priceAssumed: false };
  m = t.match(/^(.+?)\s+([+-]\d+(?:\.\d+)?|PK|PICK(?:'?EM)?)(?:\s*\(\s*([+-]\d+|even|ev)\b)?/i);
  if (m) return { market: 'spread', side: m[1].trim(), line: /^p/i.test(m[2]) ? 0 : parseFloat(m[2]), price: num(m[3]) ?? -110, priceAssumed: m[3] == null };
  return null;
}

// ---------- find the game ----------
const norm = s => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/&/g, ' and ').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const nameMatch = (team, side) => { const a = norm(team), b = norm(side); return !!b && (a === b || a.endsWith(' ' + b)); };

/** games: game_lines rows for the pick's sport. Returns { game, isHome } or null. */
export function matchGame(pick, bet, games) {
  const created = new Date(pick.created_at).getTime();
  const pool = games.filter(g => {
    const t = new Date(g.commence_time).getTime();
    return t >= created - 20 * 60e3 && t <= created + 8 * 864e5; // saved before (or right at) the start
  }).sort((x, y) => new Date(x.commence_time) - new Date(y.commence_time));
  if (bet.market === 'total') {
    // Totals name no team: use the matchup the user typed ("Duke vs UNC" -> both teams' words).
    const words = norm(pick.teams).split(/\s+vs?\s+|\s+at\s+|\s+@\s+/);
    const hit = g => words.length === 2 && words.every(w => [g.home_team, g.away_team].some(t => norm(t).includes(w)));
    const g = pool.find(hit);
    return g ? { game: g, isHome: null } : null;
  }
  for (const g of pool) {
    const h = nameMatch(g.home_team, bet.side), a = nameMatch(g.away_team, bet.side);
    if (h !== a) return { game: g, isHome: h };
  }
  return null;
}

// ---------- grade ----------
export function gradeBet(sport, bet, game, isHome) {
  const be = implied(bet.price);
  let p = null, closeLine = null, lineDiff = null;
  if (bet.market === 'moneyline') {
    let fh = game.close_fair_home;
    if (fh == null && game.home_ml != null && game.away_ml != null) fh = shinHome(implied(game.home_ml), implied(game.away_ml)); // older rows: one book
    if (fh == null) return null;
    p = isHome ? fh : 1 - fh;
  } else if (bet.market === 'spread') {
    if (game.close_home_spread == null || game.close_home_spread_fair == null) return null;
    const cx = isHome ? game.close_home_spread : -game.close_home_spread;
    const fx = isHome ? game.close_home_spread_fair : 1 - game.close_home_spread_fair;
    closeLine = cx; lineDiff = bet.line - cx;
    if (lineDiff === 0) p = fx;
    else if (MARGIN_SD[sport]) p = normCdf(normInv(fx) + lineDiff / MARGIN_SD[sport]);
    else return null;
  } else if (bet.market === 'total') {
    if (game.close_total == null || game.close_over_fair == null) return null;
    const over = bet.side === 'OVER';
    const fx = over ? game.close_over_fair : 1 - game.close_over_fair;
    closeLine = game.close_total; lineDiff = over ? game.close_total - bet.line : bet.line - game.close_total; // points in your favor
    if (lineDiff === 0) p = fx;
    else if (TOTAL_SD[sport]) p = normCdf(normInv(fx) + lineDiff / TOTAL_SD[sport]);
    else return null;
  }
  if (p == null) return null;
  const r2 = x => Math.round(x * 100) / 100;
  return { close_fair: r2(p * 100), clv_pts: r2((p - be) * 100), close_line: closeLine, clv_line_diff: lineDiff };
}
