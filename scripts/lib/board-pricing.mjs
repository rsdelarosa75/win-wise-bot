// Board pricing: the same market-anchored engine as the n8n Market Value nodes
// (workflow-fixes/nfl-v3), applied to every game on the board without an LLM.
//   fair price  = median devigged moneyline across books
//   best price  = most bettor-friendly price per side (line shopping)
//   verdict     = win-prob edge of the best price vs the fair price
// Kalshi isn't blended here (the n8n pick adds it when you open a game).

export const TIER = { strong: 4.0, edge: 2.0, slight: 0.75 }; // win-prob pts above break-even
export const LONGSHOT_ML = 400; // +400 or longer needs the EDGE tier; no SLIGHT VALUE on longshots
// Shin devig: books pad longshot prices more than favorites (favorite-longshot bias),
// so a proportional devig leaves too much win probability on big underdogs.
// Shin removes the margin unevenly; near pick'em it matches proportional.
export const shinHome = (h, a) => {
  const S = h + a; if (!(S > 1)) return h / S;
  const f = (q, z) => (Math.sqrt(z * z + 4 * (1 - z) * q * q / S) - z) / (2 * (1 - z));
  let lo = 0, hi = 0.4;
  for (let i = 0; i < 50; i++) { const z = (lo + hi) / 2; (f(h, z) + f(a, z) > 1) ? (lo = z) : (hi = z); }
  const z = (lo + hi) / 2, ph = f(h, z), pa = f(a, z);
  return ph / (ph + pa);
};
export const WATCH_FROM = 0.0;   // a book already at/better than fair, just short of a play -> "on watch"
const DEFAULT_TOTAL = { NFL: 44.5, NCAAFB: 55.5, NBA: 228, NCAAB: 145, WNBA: 165, NHL: 6, MLB: 8.5 };
const MARGIN_SPORTS = ['NFL', 'NCAAFB', 'NBA', 'NCAAB', 'WNBA'];   // spread-based projected margin
const PLAY_TIERS = ['STRONG EDGE', 'EDGE DETECTED', 'SLIGHT VALUE'];

export const implied = o => (o > 0 ? 100 / (o + 100) : Math.abs(o) / (Math.abs(o) + 100));
export const toAmerican = p => (p >= 0.5 ? Math.round((-100 * p) / (1 - p)) : Math.round((100 * (1 - p)) / p));
const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const r1 = x => (x == null ? null : Math.round(x * 10) / 10);

function pois(k, l) { let p = Math.exp(-l); for (let i = 1; i <= k; i++) p *= l / i; return p; }
function poissonWin(lf, ld) { // P(fav wins), ties to next scorer
  const share = lf / (lf + ld); let win = 0, tie = 0;
  for (let a = 0; a <= 25; a++) for (let b = 0; b <= 25; b++) { const pp = pois(a, lf) * pois(b, ld); if (a > b) win += pp; else if (a === b) tie += pp; }
  return win + tie * share;
}

/** Projected score (integers, no ties) from the market. */
export function projectScore(sport, fairHome, homeSpread, total) {
  const T = total ?? DEFAULT_TOTAL[sport] ?? 50;
  let home, away;
  if (MARGIN_SPORTS.includes(sport) && homeSpread != null) {
    const m = -homeSpread;
    home = (T + m) / 2; away = (T - m) / 2;
  } else if (fairHome != null) {
    // Poisson split of the total that reproduces the fair win probability
    const favP = Math.max(fairHome, 1 - fairHome);
    let lo = 0.5, hi = 0.95;
    for (let i = 0; i < 40; i++) { const s = (lo + hi) / 2; (poissonWin(T * s, T * (1 - s)) < favP) ? (lo = s) : (hi = s); }
    const s = (lo + hi) / 2, homeFav = fairHome >= 0.5;
    home = T * (homeFav ? s : 1 - s); away = T - home;
  } else return null;
  let h = Math.round(home), a = Math.round(away);
  if (h === a) { if (home >= away) h += 1; else a += 1; }
  return { home: h, away: a, totalUsed: T, totalPosted: total != null };
}

/** Price one Odds API event. Returns a game_board row (without updated_at). */
export function priceEvent(sport, ev) {
  const fairs = [], spreads = [], totals = [];
  let bestHome = null, bestAway = null;
  for (const b of ev.bookmakers || []) {
    const title = b.title || b.key;
    const m = b.markets || [];
    const h2h = m.find(x => x.key === 'h2h');
    const a = h2h?.outcomes?.find(o => o.name === ev.away_team), h = h2h?.outcomes?.find(o => o.name === ev.home_team);
    if (a && h && typeof a.price === 'number' && typeof h.price === 'number') {
      fairs.push(shinHome(implied(h.price), implied(a.price)));
      if (!bestHome || h.price > bestHome.price) bestHome = { price: h.price, book: title };
      if (!bestAway || a.price > bestAway.price) bestAway = { price: a.price, book: title };
    }
    const sp = m.find(x => x.key === 'spreads')?.outcomes?.find(o => o.name === ev.home_team);
    if (sp && typeof sp.point === 'number') spreads.push(sp.point);
    const ov = m.find(x => x.key === 'totals')?.outcomes?.find(o => o.name === 'Over');
    if (ov && typeof ov.point === 'number') totals.push(ov.point);
  }
  const fairHome = median(fairs);
  const homeSpread = median(spreads), total = median(totals);
  const row = {
    game_id: ev.id, sport, away_team: ev.away_team, home_team: ev.home_team, commence_time: ev.commence_time,
    books_count: fairs.length,
    fair_home: r1(fairHome != null ? fairHome * 100 : null), fair_away: r1(fairHome != null ? (1 - fairHome) * 100 : null),
    consensus_home_spread: homeSpread, consensus_total: total,
    best_home_ml: bestHome?.price ?? null, best_home_ml_book: bestHome?.book ?? null,
    best_away_ml: bestAway?.price ?? null, best_away_ml_book: bestAway?.book ?? null,
    proj_home: null, proj_away: null, verdict: 'NO ODDS',
    play_side: null, play_price: null, play_book: null, play_edge: null, best_edge: null,
    trigger_home_ml: null, trigger_away_ml: null, watch: false,
  };
  if (fairHome == null || !bestHome || !bestAway) return row;

  const proj = projectScore(sport, fairHome, homeSpread, total);
  if (proj) { row.proj_home = proj.home; row.proj_away = proj.away; }

  const edgeHome = (fairHome - implied(bestHome.price)) * 100;
  const edgeAway = (1 - fairHome - implied(bestAway.price)) * 100;
  const homeBest = edgeHome >= edgeAway;
  const e = homeBest ? edgeHome : edgeAway;
  row.best_edge = r1(e);
  const playPrice = homeBest ? bestHome.price : bestAway.price;
  const minPlay = playPrice >= LONGSHOT_ML ? TIER.edge : TIER.slight;
  row.verdict = e >= TIER.strong ? 'STRONG EDGE' : e >= TIER.edge ? 'EDGE DETECTED' : e >= minPlay ? 'SLIGHT VALUE' : 'NO EDGE';
  if (PLAY_TIERS.includes(row.verdict)) {
    row.play_side = homeBest ? ev.home_team : ev.away_team;
    row.play_price = homeBest ? bestHome.price : bestAway.price;
    row.play_book = homeBest ? bestHome.book : bestAway.book;
    row.play_edge = r1(e);
  } else {
    row.watch = e >= WATCH_FROM && fairs.length >= 3;   // close to value, enough books to trust it
  }
  const trig = p => (p - TIER.edge / 100 > 0.01 ? toAmerican(p - TIER.edge / 100) : null);
  row.trigger_home_ml = trig(fairHome);
  row.trigger_away_ml = trig(1 - fairHome);
  return row;
}

export const isPlay = v => PLAY_TIERS.includes(v);
