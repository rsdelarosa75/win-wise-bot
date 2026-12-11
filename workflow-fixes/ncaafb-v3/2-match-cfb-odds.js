// Match the CFBD-confirmed game to its Odds API entry.
// Odds API uses full "School Mascot" names (e.g. "Texas Longhorns",
// "Ohio State Buckeyes"); CFBD uses short school names ("Texas", "Ohio State").
// Match on the CFBD home/away pair — CFBD is the source of truth for the game.
// Get CFB Odds may emit the board as many items (one game each) OR as a single
// item whose json is the whole array. Flatten both shapes before matching.
let oddsGames = [];
for (const r of $input.all().map(i => i.json)) {
  if (Array.isArray(r)) oddsGames = oddsGames.concat(r);
  else if (r && r.home_team && r.away_team) oddsGames.push(r);
  else if (r && Array.isArray(r.data)) oddsGames = oddsGames.concat(r.data);
  else if (r && Array.isArray(r.body)) oddsGames = oddsGames.concat(r.body);
}
oddsGames = oddsGames.filter(g => g && g.home_team && g.away_team);

let fixture = null;
try { fixture = $('CFB Match Fixture').first().json.fixture; } catch(e) {}

const empty = { odds_matched: false, odds_str: 'No sportsbook odds matched for this game', odds_raw: '' };
if (!fixture) { return [{ json: empty }]; }

const cfbdAway = fixture.away_team_name || '';
const cfbdHome = fixture.home_team_name || '';

// Normalize: strip accents, lowercase, & -> "and", drop punctuation,
// collapse "St"/"St." -> "state", squeeze spaces.
const norm = s => (s || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/&/g, ' and ')
  .replace(/[^a-z0-9 ]/g, ' ')
  .replace(/\bst\b/g, 'state')
  .replace(/\s+/g, ' ')
  .trim();

// Score how well a CFBD short name matches an Odds API full name.
// 3 = exact, 2 = CFBD is the leading words of the Odds name (mascot trails),
// 1 = all CFBD words appear somewhere in the Odds name, 0 = no match.
const score = (cfbd, odds) => {
  const a = norm(cfbd), b = norm(odds);
  if (!a || !b) return 0;
  if (a === b) return 3;
  const aw = a.split(' '), bw = b.split(' ');
  if (bw.length >= aw.length && aw.every((w, i) => bw[i] === w)) return 2;
  if (aw.every(w => bw.includes(w))) return 1;
  return 0;
};

// Find the best-scoring board game where BOTH CFBD teams match (either orientation).
let best = null, bestScore = 0;
for (const g of oddsGames) {
  const o1 = (score(cfbdAway, g.away_team) && score(cfbdHome, g.home_team))
    ? score(cfbdAway, g.away_team) + score(cfbdHome, g.home_team) : 0;
  const o2 = (score(cfbdAway, g.home_team) && score(cfbdHome, g.away_team))
    ? score(cfbdAway, g.home_team) + score(cfbdHome, g.away_team) : 0;
  const gs = Math.max(o1, o2);
  if (gs > bestScore) { bestScore = gs; best = g; }
}

if (!best) { return [{ json: empty }]; }

const px = p => (p > 0 ? '+' + p : '' + p);
const bm = (best.bookmakers || [])[0];
const mkts = bm ? (bm.markets || []) : [];
const h2h = mkts.find(m => m.key === 'h2h');
const spr = mkts.find(m => m.key === 'spreads');

const parts = [];
if (h2h) {
  const a  = (h2h.outcomes || []).find(o => o.name === best.away_team);
  const hh = (h2h.outcomes || []).find(o => o.name === best.home_team);
  if (a && hh) parts.push('Moneyline: ' + best.away_team + ' ' + px(a.price) + ' / ' + best.home_team + ' ' + px(hh.price));
}
if (spr) {
  const a  = (spr.outcomes || []).find(o => o.name === best.away_team);
  const hh = (spr.outcomes || []).find(o => o.name === best.home_team);
  if (a && hh && a.point !== undefined && hh.point !== undefined)
    parts.push('Spread: ' + best.away_team + ' ' + px(a.point) + ' / ' + best.home_team + ' ' + px(hh.point));
}

// Favorite side (shortest/most-negative moneyline) mapped back to the CFBD
// team id, so the sanity gate can flag a short favorite with a losing record.
let oddsFavoriteId = null, oddsFavoritePrice = null;
try {
  if (h2h) {
    const ao = (h2h.outcomes || []).find(o => o.name === best.away_team);
    const ho = (h2h.outcomes || []).find(o => o.name === best.home_team);
    const favOutcome = (ao && ho) ? (ao.price <= ho.price ? ao : ho) : (ao || ho);
    if (favOutcome) {
      oddsFavoritePrice = favOutcome.price;
      const favIsAway = favOutcome.name === best.away_team;
      // orientation: 'best' matched the CFBD pair; map by score to away/home id
      const sAwayToAway = score(cfbdAway, best.away_team), sHomeToHome = score(cfbdHome, best.home_team);
      const straight = (sAwayToAway && sHomeToHome);
      oddsFavoriteId = favIsAway
        ? (straight ? fixture.away_id : fixture.home_id)
        : (straight ? fixture.home_id : fixture.away_id);
    }
  }
} catch (e) {}

// ---- v3: single-book fields (first book) for fallbacks ----
let book_away_ml = null, book_home_ml = null, book_away_spread = null, book_home_spread = null, book_away_spread_price = null, book_home_spread_price = null;
if (h2h) { const a = (h2h.outcomes || []).find(o => o.name === best.away_team), hh = (h2h.outcomes || []).find(o => o.name === best.home_team); if (a && hh) { book_away_ml = a.price; book_home_ml = hh.price; } }
if (spr) { const a = (spr.outcomes || []).find(o => o.name === best.away_team), hh = (spr.outcomes || []).find(o => o.name === best.home_team); if (a && hh && a.point !== undefined && hh.point !== undefined) { book_away_spread = a.point; book_home_spread = hh.point; book_away_spread_price = a.price ?? null; book_home_spread_price = hh.price ?? null; } }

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
    odds_home_team: best.home_team, odds_away_team: best.away_team,
    book_away_ml, book_home_ml, book_away_spread, book_home_spread, book_away_spread_price, book_home_spread_price,
    odds_favorite_id: oddsFavoriteId,
    odds_favorite_price: oddsFavoritePrice,
    odds_matched: parts.length > 0,
    odds_str:     parts.length ? parts.join(' | ') : 'Matched game but no h2h/spread markets posted yet',
    odds_raw:     JSON.stringify(best).slice(0, 1500),
    odds_book:    bm ? (bm.title || bm.key || 'book') : null,
  }
}];
