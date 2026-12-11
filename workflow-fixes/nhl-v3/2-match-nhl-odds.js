// ===== Match NHL Odds (v3) — find the requested game in the Odds API board,
// line-shop every book, and flag games that already tipped off.
// Input: 'Get NHL Odds' (all NHL events, markets h2h,spreads,totals) + 'Parse Teams'.
const pt = $('Parse Teams').first().json || {};
const reqAway = (pt.away_team || '').trim(), reqHome = (pt.home_team || '').trim();

// n8n may split the Odds API array into items or keep it as one item; handle both.
let oddsGames = [];
for (const it of $('Get NHL Odds').all()) {
  const j = it.json;
  if (Array.isArray(j)) oddsGames.push(...j);
  else if (j && j.home_team) oddsGames.push(j);
  else if (j && typeof j === 'object') oddsGames.push(...Object.values(j).filter(v => v && v.home_team));
}

const empty = { odds_matched: false, books_count: 0, game_started: false };
const norm = s => (s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const score = (want, have) => {
  const a = norm(want), b = norm(have);
  if (!a || !b) return 0;
  if (a === b) return 4;
  if (b.includes(a) || a.includes(b)) return 3;
  const nick = x => x.split(' ').pop();
  if (nick(a) === nick(b)) return 2;          // "Leafs" vs "Toronto Maple Leafs"
  return 0;
};
let best = null, bestScore = 0;
for (const g of oddsGames) {
  const s1 = (score(reqAway, g.away_team) && score(reqHome, g.home_team)) ? score(reqAway, g.away_team) + score(reqHome, g.home_team) : 0;
  const s2 = (score(reqAway, g.home_team) && score(reqHome, g.away_team)) ? score(reqAway, g.home_team) + score(reqHome, g.away_team) : 0;
  const gs = Math.max(s1, s2);
  if (gs > bestScore) { bestScore = gs; best = g; }
}
if (!best) { return [{ json: empty }]; }

const bm0 = (best.bookmakers || [])[0] || {};
const h2h = (bm0.markets || []).find(m => m.key === 'h2h');
const spr = (bm0.markets || []).find(m => m.key === 'spreads');
let book_away_ml = null, book_home_ml = null, book_away_spread = null, book_home_spread = null, book_away_spread_price = null, book_home_spread_price = null;
if (h2h) { const a = (h2h.outcomes || []).find(o => o.name === best.away_team), hh = (h2h.outcomes || []).find(o => o.name === best.home_team); if (a && hh) { book_away_ml = a.price; book_home_ml = hh.price; } }
if (spr) { const a = (spr.outcomes || []).find(o => o.name === best.away_team), hh = (spr.outcomes || []).find(o => o.name === best.home_team); if (a && hh) { book_away_spread = a.point; book_home_spread = hh.point; book_away_spread_price = a.price ?? null; book_home_spread_price = hh.price ?? null; } }

// ---- v3: line shopping across ALL books ----
// Consensus fair price = median devigged moneyline across books; best price = the
// most bettor-friendly price per side (a higher American number is always better).
const impP = o => o > 0 ? 100 / (o + 100) : Math.abs(o) / (Math.abs(o) + 100);
// Shin devig: books pad longshot prices more than favorites (favorite-longshot bias),
// so a proportional devig leaves too much win probability on big underdogs.
// Shin removes the margin unevenly; near pick'em it matches proportional.
const shinHome = (h, a) => {
  const S = h + a; if (!(S > 1)) return h / S;
  const f = (q, z) => (Math.sqrt(z * z + 4 * (1 - z) * q * q / S) - z) / (2 * (1 - z));
  let lo = 0, hi = 0.4;
  for (let i = 0; i < 50; i++) { const z = (lo + hi) / 2; (f(h, z) + f(a, z) > 1) ? (lo = z) : (hi = z); }
  const z = (lo + hi) / 2, ph = f(h, z), pa = f(a, z);
  return ph / (ph + pa);
};

const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const fairs = [], homePoints = [];
let bestHomeML = null, bestAwayML = null, bestHomeSp = null, bestAwaySp = null;
for (const b of (best.bookmakers || [])) {
  const title = b.title || b.key || 'book';
  const bm2 = b.markets || [];
  const h2 = bm2.find(m => m.key === 'h2h');
  if (h2) {
    const a = (h2.outcomes || []).find(o => o.name === best.away_team);
    const hh = (h2.outcomes || []).find(o => o.name === best.home_team);
    if (a && hh && typeof a.price === 'number' && typeof hh.price === 'number') {
      fairs.push(shinHome(impP(hh.price), impP(a.price)));
      if (!bestHomeML || hh.price > bestHomeML.price) bestHomeML = { price: hh.price, book: title };
      if (!bestAwayML || a.price > bestAwayML.price) bestAwayML = { price: a.price, book: title };
    }
  }
  const sp = bm2.find(m => m.key === 'spreads');
  if (sp) {
    const a = (sp.outcomes || []).find(o => o.name === best.away_team);
    const hh = (sp.outcomes || []).find(o => o.name === best.home_team);
    if (a && hh && typeof a.point === 'number' && typeof hh.point === 'number') {
      homePoints.push(hh.point);
      const better = (cur, pt, pr) => !cur || pt > cur.point || (pt === cur.point && (pr ?? -110) > (cur.price ?? -110));
      if (better(bestHomeSp, hh.point, hh.price)) bestHomeSp = { point: hh.point, price: hh.price ?? -110, book: title };
      if (better(bestAwaySp, a.point, a.price)) bestAwaySp = { point: a.point, price: a.price ?? -110, book: title };
    }
  }
}
const shop = {
  books_count: fairs.length,
  consensus_home_fair: median(fairs),
  consensus_home_spread: median(homePoints),
  best_home_ml: bestHomeML ? bestHomeML.price : null, best_home_ml_book: bestHomeML ? bestHomeML.book : null,
  best_away_ml: bestAwayML ? bestAwayML.price : null, best_away_ml_book: bestAwayML ? bestAwayML.book : null,
  best_home_spread: bestHomeSp ? bestHomeSp.point : null, best_home_spread_price: bestHomeSp ? bestHomeSp.price : null, best_home_spread_book: bestHomeSp ? bestHomeSp.book : null,
  best_away_spread: bestAwaySp ? bestAwaySp.point : null, best_away_spread_price: bestAwaySp ? bestAwaySp.price : null, best_away_spread_book: bestAwaySp ? bestAwaySp.book : null,
};

// ---- NHL: devigged puck line at the consensus line ----
// Puck lines are almost always -1.5/+1.5, priced with big juice (e.g. -1.5 +170 / +1.5 -200).
// The consensus cover probability comes from books posting exactly the consensus line.
const puckFairs = [];
if (shop.consensus_home_spread != null) {
  for (const b of (best.bookmakers || [])) {
    const sp = (b.markets || []).find(m => m.key === 'spreads');
    const a = sp && (sp.outcomes || []).find(o => o.name === best.away_team);
    const hh = sp && (sp.outcomes || []).find(o => o.name === best.home_team);
    if (a && hh && hh.point === shop.consensus_home_spread && typeof hh.price === 'number' && typeof a.price === 'number') puckFairs.push(shinHome(impP(hh.price), impP(a.price)));
  }
}
shop.consensus_home_spread_fair = median(puckFairs);

// ---- v4: totals consensus (for Bobby's projected score) ----
const totalPoints = [];
for (const b of (best.bookmakers || [])) {
  const t = (b.markets || []).find(m => m.key === 'totals');
  const over = t && (t.outcomes || []).find(o => o.name === 'Over');
  if (over && typeof over.point === 'number') totalPoints.push(over.point);
}
shop.consensus_total = median(totalPoints);

// Once a game kicks off, the Odds API returns IN-GAME prices. The pregame engine
// must not price those (it mistook a live Seahawks -7.5 +125 for a STRONG EDGE).
const game_started = !!best.commence_time && new Date(best.commence_time).getTime() <= Date.now();



return [{
  json: {
    ...shop,
    odds_matched: true, game_started, odds_commence_time: best.commence_time || null,
    odds_home_team: best.home_team, odds_away_team: best.away_team, odds_book: bm0.title || null,
    book_away_ml, book_home_ml, book_away_spread, book_home_spread, book_away_spread_price, book_home_spread_price,
  }
}];
