// ===== Match Odds (NCAAB v3) — find the requested game in the Odds API board,
// line-shop every book, and flag games that already tipped off.
// Input: 'Get Odds' (all college basketball events, markets h2h,spreads,totals) + 'Parse Teams'.
const pt = $('Parse Teams').first().json || {};
const reqAway = (pt.away_team || '').trim(), reqHome = (pt.home_team || '').trim();

// n8n may split the Odds API array into items or keep it as one item; handle both.
let oddsGames = [];
for (const it of $('Get Odds').all()) {
  const j = it.json;
  if (Array.isArray(j)) oddsGames.push(...j);
  else if (j && j.home_team) oddsGames.push(j);
  else if (j && typeof j === 'object') oddsGames.push(...Object.values(j).filter(v => v && v.home_team));
}

const empty = { odds_matched: false, books_count: 0, game_started: false };
const norm0 = s => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/&/g, ' and ').replace(/[^a-z0-9 ]/g, ' ').replace(/\bsaint\b/g, 'st').replace(/\bstate\b/g, 'st').replace(/\s+/g, ' ').trim();
// Common fan names -> the school name the Odds API uses.
const ALIAS = {
  'unc': 'north carolina', 'carolina': 'north carolina', 'tar heels': 'north carolina',
  'pitt': 'pittsburgh', 'cuse': 'syracuse', 'zags': 'gonzaga', 'nova': 'villanova',
  'uk': 'kentucky', 'ku': 'kansas', 'k st': 'kansas st', 'msu': 'michigan st', 'osu': 'ohio st',
  'miss st': 'mississippi st', 'fsu': 'florida st', 'nc central': 'north carolina central',
  'uva': 'virginia', 'vt': 'virginia tech', 'gw': 'george washington', 'wazzu': 'washington st',
  'miami fl': 'miami hurricanes', 'miami florida': 'miami hurricanes', 'the u': 'miami hurricanes',
  'miami ohio': 'miami oh', 'miami of ohio': 'miami oh',
  'smc': 'st marys', 'st marys': 'st marys', 'st johns': 'st johns', 'uconn': 'uconn', 'umass': 'umass',
};
const norm = s => { const n = norm0(s); return ALIAS[n] || n; };
const score = (want, have) => {
  const a = norm(want), b = norm(have);
  if (!a || !b) return 0;
  if (a === b) return 4;
  if (b.includes(a) || a.includes(b)) return 3;
  // No nickname-only match in college: "Wildcats" is Kentucky, Arizona, Villanova, Kansas State...
  return 0;
};
// College teams can meet twice; prefer the game on the requested date (US Eastern).
let targetDate = '';
try { targetDate = ((($('Webhook').first().json.body) || {}).targetDate || '').slice(0, 10); } catch (e) {}
const usDate = iso => { try { return new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }); } catch (e) { return ''; } };
let best = null, bestScore = 0;
for (const g of oddsGames) {
  const s1 = (score(reqAway, g.away_team) && score(reqHome, g.home_team)) ? score(reqAway, g.away_team) + score(reqHome, g.home_team) : 0;
  const s2 = (score(reqAway, g.home_team) && score(reqHome, g.away_team)) ? score(reqAway, g.home_team) + score(reqHome, g.away_team) : 0;
  let gs = Math.max(s1, s2);
  if (gs && targetDate && usDate(g.commence_time) === targetDate) gs += 10;
  if (gs > bestScore || (gs === bestScore && best && g.commence_time < best.commence_time)) { bestScore = gs; best = g; }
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
