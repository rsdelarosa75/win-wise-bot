// Match the nflverse-confirmed game to its Odds API entry.
// Odds API uses full "City Nickname" names ("Kansas City Chiefs"); our fixture
// already carries the canonical full names. Match on NICKNAME (the last word),
// which is unique across all 32 teams — this is what stops the two New York and
// two Los Angeles clubs from cross-matching. City alone never scores a match.
// Get NFL Odds may emit the board as many items OR as one item wrapping the array.
let oddsGames = [];
for (const r of $input.all().map(i => i.json)) {
  if (Array.isArray(r)) oddsGames = oddsGames.concat(r);
  else if (r && r.home_team && r.away_team) oddsGames.push(r);
  else if (r && Array.isArray(r.data)) oddsGames = oddsGames.concat(r.data);
  else if (r && Array.isArray(r.body)) oddsGames = oddsGames.concat(r.body);
}
oddsGames = oddsGames.filter(g => g && g.home_team && g.away_team);

let fixture = null;
try { fixture = $('NFL Match Fixture').first().json.fixture; } catch (e) {}

const empty = { odds_matched: false, odds_str: 'No sportsbook odds matched for this game', odds_raw: '' };
if (!fixture) { return [{ json: empty }]; }

const fixAway = fixture.away_team_name || '';
const fixHome = fixture.home_team_name || '';

const norm = s => (s || '')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const nick = s => { const w = norm(s).split(' ').filter(Boolean); return w.length ? w[w.length - 1] : ''; };

// 3 = exact full-name match, 2 = same nickname, 0 = no match (city alone never matches).
const score = (a, b) => {
  const na = norm(a), nb = norm(b);
  if (!na || !nb) return 0;
  if (na === nb) return 3;
  const ka = nick(a), kb = nick(b);
  if (ka && ka === kb) return 2;
  return 0;
};

let best = null, bestScore = 0;
for (const g of oddsGames) {
  const straight = (score(fixAway, g.away_team) && score(fixHome, g.home_team))
    ? score(fixAway, g.away_team) + score(fixHome, g.home_team) : 0;
  const swapped = (score(fixAway, g.home_team) && score(fixHome, g.away_team))
    ? score(fixAway, g.home_team) + score(fixHome, g.away_team) : 0;
  const gs = Math.max(straight, swapped);
  if (gs > bestScore) { bestScore = gs; best = g; }
}

if (!best) { return [{ json: empty }]; }

const px = p => (p > 0 ? '+' + p : '' + p);
const bm = (best.bookmakers || [])[0];
const mkts = bm ? (bm.markets || []) : [];
const h2h = mkts.find(m => m.key === 'h2h');
const spr = mkts.find(m => m.key === 'spreads');

const parts = [];
let book_away_ml = null, book_home_ml = null;
let book_away_spread = null, book_home_spread = null, book_away_spread_price = null, book_home_spread_price = null;
if (h2h) {
  const a  = (h2h.outcomes || []).find(o => o.name === best.away_team);
  const hh = (h2h.outcomes || []).find(o => o.name === best.home_team);
  if (a && hh) {
    book_away_ml = a.price; book_home_ml = hh.price;
    parts.push('Moneyline: ' + best.away_team + ' ' + px(a.price) + ' / ' + best.home_team + ' ' + px(hh.price));
  }
}
if (spr) {
  const a  = (spr.outcomes || []).find(o => o.name === best.away_team);
  const hh = (spr.outcomes || []).find(o => o.name === best.home_team);
  if (a && hh && a.point !== undefined && hh.point !== undefined) {
    book_away_spread = a.point; book_home_spread = hh.point;
    book_away_spread_price = a.price ?? null; book_home_spread_price = hh.price ?? null;
    parts.push('Spread: ' + best.away_team + ' ' + px(a.point) + ' / ' + best.home_team + ' ' + px(hh.point));
  }
}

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
    game_started, odds_commence_time: best.commence_time || null,
    odds_matched: parts.length > 0,
    odds_str:     parts.length ? parts.join(' | ') : 'Matched game but no h2h/spread markets posted yet',
    odds_raw:     JSON.stringify(best).slice(0, 1500),
    odds_book:    bm ? (bm.title || bm.key || 'book') : null,
    book_away_ml, book_home_ml,
    book_away_spread, book_home_spread, book_away_spread_price, book_home_spread_price,
  }
}];
