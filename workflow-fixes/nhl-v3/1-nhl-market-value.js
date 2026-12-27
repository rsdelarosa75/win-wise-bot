// ===== NHL Market Value v3 — MARKET-ANCHORED (deterministic) — computed BEFORE the LLM.
// The LLM may NOT recompute or contradict these numbers. Home perspective throughout.
//
// Same engine as NFL/NCAAFB/NBA/NCAAB v3, with hockey math:
// - Fair price = consensus Shin-devigged moneyline across all books, blended 50/50 with
//   liquid Kalshi. Edges come only from line shopping or a liquid Kalshi disagreement.
// - Puck line (+/-1.5) is priced from the books' own devigged puck line at the consensus
//   line. A Poisson goals model is used only to move it when Kalshi shifts the fair price,
//   or to price a book posting a different line. (Raw Poisson undercounts empty-net goals,
//   so it never sets the puck line price on its own when the market has one.)
// - Bobby's Call = Poisson split of the consensus total that reproduces the fair win prob.
const MODEL_WEIGHT = 0;     // no NHL power ratings in v3
const KALSHI_WEIGHT = 0.5;  // share of liquid Kalshi in the fair price (rest = devigged book)
const KALSHI_MIN_VOLUME = 10000; // contracts; NHL Kalshi markets are thinner than NBA
const DEFAULT_TOTAL = 6.0;
const TIER = { strong: 4.0, edge: 2.0, slight: 0.75 }; // win-prob pts above break-even
// Longshot moneylines (+400 or longer): a small edge on a ~15% chance is noise,
// so they need at least the EDGE tier to count. SLIGHT VALUE is off for them.
const LONGSHOT_ML = 400;

const imp = o => o > 0 ? 100 / (o + 100) : Math.abs(o) / (Math.abs(o) + 100);
const payout100 = o => o > 0 ? o : 10000 / Math.abs(o);
const fairML = p => (p == null || p <= 0 || p >= 1) ? null : (p >= 0.5 ? Math.round(-100 * p / (1 - p)) : Math.round(100 * (1 - p) / p));
const pct = x => x == null ? null : Math.round(x * 1000) / 10;
const r2  = x => x == null ? null : Math.round(x * 100) / 100;
const sg  = n => (n != null && n > 0 ? '+' : '') + n;
const clamp = x => Math.min(0.99, Math.max(0.01, x));

// ---------- Poisson hockey model ----------
// Regulation goals ~ Poisson. A regulation tie goes to OT/shootout and ends 1 goal apart,
// won by each side in proportion to its scoring rate.
function pois(k, l) { let p = Math.exp(-l); for (let i = 1; i <= k; i++) p *= l / i; return p; }
function marginDist(lh, la) { // P(regulation margin = m), home minus away
  const d = {};
  for (let h = 0; h <= 15; h++) for (let a = 0; a <= 15; a++) { const m = h - a; d[m] = (d[m] || 0) + pois(h, lh) * pois(a, la); }
  return d;
}
function winProb(lh, la) { const d = marginDist(lh, la); let w = 0; for (const m in d) if (+m > 0) w += d[m]; return w + (d[0] || 0) * lh / (lh + la); }
function split(total, pHome) { // home share of the total that reproduces pHome
  let lo = 0.2, hi = 0.8;
  for (let i = 0; i < 40; i++) { const s = (lo + hi) / 2; winProb(total * s, total * (1 - s)) < pHome ? (lo = s) : (hi = s); }
  const s = (lo + hi) / 2; return [total * s, total * (1 - s)];
}
function coverHome(line, total, pHome) { // P(home covers home line `line`), OT games end 1 apart
  const [lh, la] = split(total, pHome), d = marginDist(lh, la), sh = lh / (lh + la);
  let p = 0;
  for (const k in d) {
    const m = +k;
    if (m !== 0) { if (m + line > 0) p += d[k]; }
    else { if (1 + line > 0) p += d[k] * sh; if (-1 + line > 0) p += d[k] * (1 - sh); }
  }
  return p;
}

let mo = {};
try { mo = $('Match NHL Odds').first().json || {}; } catch (e) {}
// Orientation follows the Odds API event (its home/away), so prices never get flipped.
const hName = mo.odds_home_team || 'Home';
const aName = mo.odds_away_team || 'Away';

const has = v => v != null && v !== '' && !isNaN(parseFloat(v));
const pick = (a, b) => has(a) ? a : b;
const bHomeSpread   = has(pick(mo.best_home_spread, mo.book_home_spread)) ? parseFloat(pick(mo.best_home_spread, mo.book_home_spread)) : null;
const bAwaySpread   = has(pick(mo.best_away_spread, mo.book_away_spread)) ? parseFloat(pick(mo.best_away_spread, mo.book_away_spread)) : null;
const bHomeSpreadPx = has(pick(mo.best_home_spread_price, mo.book_home_spread_price)) ? parseInt(pick(mo.best_home_spread_price, mo.book_home_spread_price), 10) : null;
const bAwaySpreadPx = has(pick(mo.best_away_spread_price, mo.book_away_spread_price)) ? parseInt(pick(mo.best_away_spread_price, mo.book_away_spread_price), 10) : null;
const bHomeML = has(pick(mo.best_home_ml, mo.book_home_ml)) ? parseInt(pick(mo.best_home_ml, mo.book_home_ml), 10) : null;
const bAwayML = has(pick(mo.best_away_ml, mo.book_away_ml)) ? parseInt(pick(mo.best_away_ml, mo.book_away_ml), 10) : null;
const consensusSpreadHome = has(mo.consensus_home_spread) ? parseFloat(mo.consensus_home_spread) : null;
const consensusPuckFair = has(mo.consensus_home_spread_fair) ? parseFloat(mo.consensus_home_spread_fair) : null;
const totalUsed = has(mo.consensus_total) ? parseFloat(mo.consensus_total) : DEFAULT_TOTAL;
const booksCount = has(mo.books_count) ? parseInt(mo.books_count, 10) : 1;

let fairHome = null, fairAway = null, beHome = null, beAway = null;
if (bHomeML != null && bAwayML != null) {
  const rh = imp(bHomeML), ra = imp(bAwayML), s = rh + ra;
  if (s > 0) { fairHome = rh / s; fairAway = ra / s; }
  beHome = rh; beAway = ra;
}

// ---------- Kalshi ----------
let kHomePct=null,kAwayPct=null,kAskHome=null,kAskAway=null,kLiquid=false,kAvail=false;
try {
  const mk = $('Match Kalshi Teams').first().json;
  const ke = mk && mk.kalshi_available ? mk.kalshi_edge : null;
  if (ke) {
    const n = s => (s || '').toLowerCase();
    const nickOf = s => n(s).trim().split(/\s+/).pop();
    const yesIsHome = typeof ke.yes_is_home === 'boolean' ? ke.yes_is_home : (n(hName).includes(n(ke.yes_team)) || n(ke.yes_team).includes(nickOf(hName)));
    const yes = parseFloat(ke.yes_implied_pct), no = parseFloat(ke.no_implied_pct);
    if (!isNaN(yes) && !isNaN(no)) {
      kAvail = true;
      kHomePct = yesIsHome ? yes : no; kAwayPct = yesIsHome ? no : yes;
      kAskHome = 100 - kAwayPct; kAskAway = 100 - kHomePct; // buy cost = 100 minus the other side's bid
      kLiquid = parseFloat(ke.volume || 0) >= KALSHI_MIN_VOLUME;
    }
  }
} catch(e){}

// ---------- FAIR PRICE (market-anchored) ----------
if (has(mo.consensus_home_fair)) { fairHome = parseFloat(mo.consensus_home_fair); fairAway = 1 - fairHome; }
const bookFairHome = fairHome;
let kFairHome = null;
if (kLiquid && kHomePct != null && kAwayPct != null && kHomePct + kAwayPct > 0) kFairHome = kHomePct / (kHomePct + kAwayPct);
let pHome = null, pAway = null, fair_source = 'none';
if (bookFairHome != null) {
  pHome = kFairHome != null ? (1 - KALSHI_WEIGHT) * bookFairHome + KALSHI_WEIGHT * kFairHome : bookFairHome;
  fair_source = kFairHome != null ? 'book+kalshi' : 'book';
} else if (kFairHome != null) { pHome = kFairHome; fair_source = 'kalshi'; }
if (pHome != null) pAway = 1 - pHome;
const model_available = pHome != null;

// ---------- PUCK LINE ----------
// Cover prob at any home line: the market's devigged puck line at the consensus line, plus the
// Poisson difference for (a) Kalshi moving the fair price and (b) a book posting another line.
const pCoverAtHomeLine = line => {
  if (pHome == null || line == null) return null;
  const poisNow = coverHome(line, totalUsed, pHome);
  if (consensusPuckFair == null || consensusSpreadHome == null || bookFairHome == null) return clamp(poisNow);
  const anchorGap = consensusPuckFair - coverHome(consensusSpreadHome, totalUsed, bookFairHome); // empty nets etc.
  return clamp(poisNow + anchorGap);
};
const pCoverHome = bHomeSpread != null ? pCoverAtHomeLine(bHomeSpread) : null;
const pCoverAway = bAwaySpread != null ? (() => { const p = pCoverAtHomeLine(-bAwaySpread); return p == null ? null : clamp(1 - p); })() : null;

const mlEdgeHome = (pHome != null && beHome != null) ? (pHome - beHome) : null;
const mlEdgeAway = (pAway != null && beAway != null) ? (pAway - beAway) : null;
const evSpreadHome = (pCoverHome != null && bHomeSpreadPx != null) ? (pCoverHome * payout100(bHomeSpreadPx) - (1 - pCoverHome) * 100) : null;
const evSpreadAway = (pCoverAway != null && bAwaySpreadPx != null) ? (pCoverAway * payout100(bAwaySpreadPx) - (1 - pCoverAway) * 100) : null;
const evMlHome = (pHome != null && bHomeML != null) ? (pHome * payout100(bHomeML) - (1 - pHome) * 100) : null;
const evMlAway = (pAway != null && bAwayML != null) ? (pAway * payout100(bAwayML) - (1 - pAway) * 100) : null;

let best_side = null, best_market = null, best_price = null, best_ev = null;
if (model_available) {
  const opts = [
    { side: hName, market: 'spread', price: bHomeSpreadPx, ev: evSpreadHome },
    { side: aName, market: 'spread', price: bAwaySpreadPx, ev: evSpreadAway },
    { side: hName, market: 'moneyline', price: bHomeML, ev: evMlHome },
    { side: aName, market: 'moneyline', price: bAwayML, ev: evMlAway },
  ].filter(o => o.ev != null && o.price != null);
  if (opts.length) { opts.sort((a, b) => b.ev - a.ev); const b = opts[0]; best_side = b.side; best_market = b.market; best_price = b.price; best_ev = r2(b.ev); }
}
const bestWinProb = best_side === hName ? pHome : best_side === aName ? pAway : null;

// Moneyline price at which each side clears the EDGE tier vs the fair price.
const trigML = p => (p == null || p - TIER.edge / 100 <= 0.01) ? null : fairML(p - TIER.edge / 100);
const trig_home = trigML(pHome), trig_away = trigML(pAway);

const P = x => pct(x) == null ? 'n/a' : pct(x) + '%';
const NL = String.fromCharCode(10);
let bookName = mo.odds_book || 'book';
const mv_str = [
  'FAIR WIN PROB (market-anchored, source ' + fair_source + '): ' + hName + ' ' + P(pHome) + ' | ' + aName + ' ' + P(pAway) +
    ' [book devig ' + P(bookFairHome) + ' home' + (kFairHome != null ? ', Kalshi ' + P(kFairHome) + ' home, weight ' + KALSHI_WEIGHT : ', no liquid Kalshi') + ']',
  'PUCK LINE COVER PROB: ' + hName + ' ' + (bHomeSpread != null ? sg(bHomeSpread) : 'n/a') + ' -> ' + P(pCoverHome) + ' | ' + aName + ' ' + (bAwaySpread != null ? sg(bAwaySpread) : 'n/a') + ' -> ' + P(pCoverAway) +
    (consensusPuckFair != null ? ' [market puck line ' + hName + ' ' + sg(consensusSpreadHome) + ' devigged ' + P(consensusPuckFair) + ']' : ''),
  'BEST PRICES (line shopping across ' + booksCount + ' books): ' + hName + ' ML ' + (bHomeML != null ? sg(bHomeML) + ' @ ' + (mo.best_home_ml_book || bookName) : 'n/a') + ' | ' + aName + ' ML ' + (bAwayML != null ? sg(bAwayML) + ' @ ' + (mo.best_away_ml_book || bookName) : 'n/a'),
  'MONEYLINE: ' + hName + ' ' + (bHomeML != null ? sg(bHomeML) : 'n/a') + ' (break-even ' + P(beHome) + ', fair ' + P(pHome) + ', edge ' + (pct(mlEdgeHome) == null ? 'n/a' : sg(pct(mlEdgeHome)) + '%') + ', fair price ' + (fairML(pHome) == null ? 'n/a' : sg(fairML(pHome))) + ') | ' + aName + ' ' + (bAwayML != null ? sg(bAwayML) : 'n/a') + ' (break-even ' + P(beAway) + ', fair ' + P(pAway) + ', edge ' + (pct(mlEdgeAway) == null ? 'n/a' : sg(pct(mlEdgeAway)) + '%') + ', fair price ' + (fairML(pAway) == null ? 'n/a' : sg(fairML(pAway))) + ')',
  'EV PER $100: ' + hName + ' puck line ' + (evSpreadHome == null ? 'n/a' : sg(r2(evSpreadHome))) + ' | ' + aName + ' puck line ' + (evSpreadAway == null ? 'n/a' : sg(r2(evSpreadAway))) + ' | ' + hName + ' ML ' + (evMlHome == null ? 'n/a' : sg(r2(evMlHome))) + ' | ' + aName + ' ML ' + (evMlAway == null ? 'n/a' : sg(r2(evMlAway))),
  'LINE TRIGGERS (moneyline): ' + hName + ' becomes a play at ' + (trig_home == null ? 'n/a' : sg(trig_home)) + ' or better; ' + aName + ' at ' + (trig_away == null ? 'n/a' : sg(trig_away)) + ' or better',
].join(NL);

// ---------- Layer-1 headline (deterministic) ----------
const KFEE = a => Math.min(0.035, 0.07*a*(1-a));
const amFromCost = c => (c<=0||c>=1)?null:(c>=0.5?Math.round(-100*c/(1-c)):Math.round(100*(1-c)/c));
const bobbyIsHome = best_side===hName;
let headline_price=null, headline_venue=null, breakeven=null, bobbyProb=null, headline_line=null;
if (best_side && best_market==='moneyline') {
  const bookML = bobbyIsHome?bHomeML:bAwayML; bobbyProb = bobbyIsHome?pHome:pAway;
  const bookImp = bookML!=null?imp(bookML):null;
  const askP = bobbyIsHome?kAskHome:kAskAway;
  let kNetImp=null,kNetAm=null; if (askP!=null && kLiquid) { const a=askP/100, cost=a+KFEE(a); kNetImp=cost; kNetAm=amFromCost(cost); }
  if (bookImp!=null && (kNetImp==null || bookImp<=kNetImp)) { headline_price=bookML; headline_venue='book'; breakeven=bookImp; }
  else if (kNetImp!=null) { headline_price=kNetAm; headline_venue='Kalshi'; breakeven=kNetImp; }
} else if (best_side && best_market==='spread') {
  const spPx = bobbyIsHome?bHomeSpreadPx:bAwaySpreadPx; bobbyProb = bobbyIsHome?pCoverHome:pCoverAway;
  headline_price=spPx; headline_venue='book'; breakeven = spPx!=null?imp(spPx):null;
  headline_line = bobbyIsHome?bHomeSpread:bAwaySpread;
}
const edgePctHead = (bobbyProb!=null && breakeven!=null) ? (bobbyProb - breakeven)*100 : null;
let verdict = 'NO EDGE';
const gameStarted = mo.game_started === true;
if (gameStarted || !model_available) verdict='STAY AWAY';
else if (!best_side || edgePctHead == null || best_ev == null || best_ev <= 0) verdict='NO EDGE';
else {
  const e = edgePctHead;
  // Longshots: plus-money moneylines at +400 or longer, and puck lines at +400 or longer.
  const longshot = headline_price != null && headline_price >= LONGSHOT_ML;
  const minPlay = longshot ? TIER.edge : TIER.slight;
  verdict = e >= TIER.strong ? 'STRONG EDGE' : e >= TIER.edge ? 'EDGE DETECTED' : e >= minPlay ? 'SLIGHT VALUE' : 'NO EDGE';
}
const BANNER_EMOJI = { 'STRONG EDGE':'🔥','EDGE DETECTED':'✅','SLIGHT VALUE':'🧭','NO EDGE':'⚪','STAY AWAY':'🛑' };
const emeter = e => { if (e==null) return '▱▱▱▱▱'; const n = e<1?0:e<2.5?1:e<4?2:e<6?3:e<9?4:5; return '▰'.repeat(n)+'▱'.repeat(5-n); };
// Full team names: "Maple Leafs", "Blue Jackets", "Golden Knights" don't survive a last-word cut.
const nick = s => (s || '').trim().toUpperCase();
const title = s => (s || '').trim();
const sideBook = best_market==='moneyline' ? (bobbyIsHome ? mo.best_home_ml_book : mo.best_away_ml_book) : (bobbyIsHome ? mo.best_home_spread_book : mo.best_away_spread_book);
const venueLabel = headline_venue==='Kalshi' ? 'Kalshi' : (sideBook || bookName);
let betCore = '';
if (best_market==='moneyline') betCore = nick(best_side)+' ML'+(headline_price!=null?' '+sg(headline_price):'');
else if (best_market==='spread') betCore = nick(best_side)+(headline_line!=null?' '+sg(headline_line):'')+(headline_price!=null?' ('+sg(headline_price)+')':''); /* price shown so CLV can grade it */
const headline_bet = best_side ? (betCore + ' · ' + venueLabel) : 'No play';

// ---------- BOBBY'S BEST BET (code-picked, NO EDGE only, pregame) ----------
// Heavy-favorite moneylines are excluded: under Shin devig the margin sits mostly on the
// underdog, so a -1200 favorite always looks "closest to break-even" while risking $1,200
// to win $100. A best bet has to be a bet a person would actually make.
const BEST_BET_MAX_FAV = -250;
// When the market is priced right, Bobby still names one honest, actionable pick —
// the single highest-EV priced option among the same 4 candidates above, chosen by
// code, never the LLM. This is NOT a mispricing claim; the headline says so plainly.
let best_bet_str = null, best_bet_edge_pct = null, best_bet_ev_per_100 = null,
    best_bet_side = null, best_bet_market = null, best_bet_price = null;
if (verdict === 'NO EDGE' && !gameStarted) {
  const bbOpts = [
    { side: hName, market: 'spread', price: bHomeSpreadPx, line: bHomeSpread, book: mo.best_home_spread_book, ev: evSpreadHome, edgePct: (pCoverHome != null && bHomeSpreadPx != null) ? (pCoverHome - imp(bHomeSpreadPx)) * 100 : null },
    { side: aName, market: 'spread', price: bAwaySpreadPx, line: bAwaySpread, book: mo.best_away_spread_book, ev: evSpreadAway, edgePct: (pCoverAway != null && bAwaySpreadPx != null) ? (pCoverAway - imp(bAwaySpreadPx)) * 100 : null },
    { side: hName, market: 'moneyline', price: bHomeML, line: null, book: mo.best_home_ml_book, ev: evMlHome, edgePct: mlEdgeHome != null ? mlEdgeHome * 100 : null },
    { side: aName, market: 'moneyline', price: bAwayML, line: null, book: mo.best_away_ml_book, ev: evMlAway, edgePct: mlEdgeAway != null ? mlEdgeAway * 100 : null },
  ].filter(o => o.ev != null && o.price != null && !(o.market === 'moneyline' && (o.price >= LONGSHOT_ML || o.price < BEST_BET_MAX_FAV)));
  if (bbOpts.length) {
    const maxEv = Math.max(...bbOpts.map(o => o.ev));
    const nearTop = bbOpts.filter(o => maxEv - o.ev <= 0.25);        // tie within 0.25 of the best EV
    const spreadNearTop = nearTop.filter(o => o.market === 'spread');
    const pool = spreadNearTop.length ? spreadNearTop : nearTop;      // on a tie, prefer the puck line
    pool.sort((a, b) => b.ev - a.ev);
    const bb = pool[0];
    best_bet_side = bb.side; best_bet_market = bb.market; best_bet_price = bb.price;
    best_bet_ev_per_100 = r2(bb.ev); best_bet_edge_pct = bb.edgePct != null ? Math.round(bb.edgePct * 10) / 10 : null;
    const bbBook = bb.book || bookName;
    best_bet_str = bb.market === 'moneyline'
      ? (nick(bb.side) + ' ML ' + sg(bb.price) + ' · ' + bbBook)
      : (nick(bb.side) + ' ' + sg(bb.line) + ' (' + sg(bb.price) + ') · ' + bbBook);
  }
}

const bobby_pct = bobbyProb!=null?Math.round(bobbyProb*1000)/10:null;
const breakeven_pct = breakeven!=null?Math.round(breakeven*1000)/10:null;
const edge_pct_head = edgePctHead!=null?Math.round(edgePctHead*10)/10:null;
const bobbyWhole = bobbyProb!=null?Math.round(bobbyProb*100):null;
const statLine = (bobbyWhole!=null && breakeven_pct!=null) ? ('Bobby ' + bobbyWhole + '% · Break-even ' + breakeven_pct + '% · Edge **' + sg(edge_pct_head) + '%** ' + emeter(edge_pct_head)) : '';
const bestBetHeadline = best_bet_str ? ['🎯 **BOBBY\'S BEST BET**', '**' + best_bet_str + '**', 'Edge ' + sg(best_bet_edge_pct) + '% · best price on the board, not a mispricing'].join(NL) : null;
const headline_str = (best_side && verdict !== 'NO EDGE' && verdict !== 'STAY AWAY')
  ? [BANNER_EMOJI[verdict] + ' **' + verdict + '**', '**' + betCore + '** · ' + venueLabel, statLine].filter(Boolean).join(NL)
  : (verdict === 'NO EDGE' && bestBetHeadline)
    ? bestBetHeadline
    : [BANNER_EMOJI[verdict] + ' **' + verdict + '**', verdict === 'STAY AWAY' ? (gameStarted ? 'Game already started: these are in-game odds. Use Live Pick for an in-game read.' : 'No odds to price this game — pass') : 'Market has this priced right — pass'].join(NL);
let kalshi_factor = null;
if (kAvail && kLiquid && best_side) { const kB = bobbyIsHome?kHomePct:kAwayPct; const bookB = bobbyIsHome?pct(fairHome):pct(fairAway); if (kB!=null && bookB!=null) { const d = kB - bookB; if (d >= 1.5) kalshi_factor = '✅ Kalshi sides with Bobby — ' + best_side + ' ' + kB.toFixed(1) + '% vs book ' + bookB.toFixed(1) + '% (liquid)'; else if (d <= -1.5) kalshi_factor = '⚠️ Kalshi leans against the pick — ' + best_side + ' ' + kB.toFixed(1) + '% vs book ' + bookB.toFixed(1) + '% (liquid)'; else kalshi_factor = '📈 Kalshi matches the books (' + kB.toFixed(1) + '%): no extra signal'; } }
const triggers_str = (trig_home!=null || trig_away!=null) ? [trig_home!=null ? nick(hName) + ' ML ' + sg(trig_home) + ' or better' : null, trig_away!=null ? nick(aName) + ' ML ' + sg(trig_away) + ' or better' : null].filter(Boolean).join(' · ') : 'n/a';

// ---------- BOBBY'S CALL (projected score) + LEAN options ----------
// Poisson split of the consensus total that reproduces the fair win prob. Whole goals, no ties.
let proj_home = null, proj_away = null, call_str = null, proj_home_xg = null, proj_away_xg = null;
if (pHome != null) {
  const [lh, la] = split(totalUsed, pHome);
  proj_home_xg = r2(lh); proj_away_xg = r2(la);
  proj_home = Math.round(lh); proj_away = Math.round(la);
  if (proj_home === proj_away) { if (pHome >= 0.5) proj_home += 1; else proj_away += 1; }
  const homeWins = proj_home > proj_away;
  const w = homeWins ? hName : aName, l = homeWins ? aName : hName;
  const ws = homeWins ? proj_home : proj_away, ls = homeWins ? proj_away : proj_home;
  call_str = title(w) + ' ' + ws + ', ' + title(l) + ' ' + ls +
    (has(mo.consensus_total) ? '' : ' (no total posted; league-average total used)');
}
const fmtSpread = (team, pt, px, book) => (pt == null || px == null ? null : nick(team) + ' ' + sg(pt) + ' (' + sg(px) + (book ? ' · ' + book : '') + ')');
const lean_options = [
  fmtSpread(hName, bHomeSpread, bHomeSpreadPx, mo.best_home_spread_book),
  fmtSpread(aName, bAwaySpread, bAwaySpreadPx, mo.best_away_spread_book),
  bHomeML != null ? nick(hName) + ' ML ' + sg(bHomeML) + (mo.best_home_ml_book ? ' (' + mo.best_home_ml_book + ')' : '') : null,
  bAwayML != null ? nick(aName) + ' ML ' + sg(bAwayML) + (mo.best_away_ml_book ? ' (' + mo.best_away_ml_book + ')' : '') : null,
].filter(Boolean);
const is_play = ['STRONG EDGE', 'EDGE DETECTED', 'SLIGHT VALUE'].includes(verdict);
if (gameStarted) { call_str = null; lean_options.length = 0; } // in-game prices: no pregame call or lean

return [{ json: {
  market_value_available: model_available,
  model_win_prob_home: pct(pHome), model_win_prob_away: pct(pAway),
  cover_prob_home: pct(pCoverHome), cover_prob_away: pct(pCoverAway),
  devig_home: pct(fairHome), devig_away: pct(fairAway),
  be_home: pct(beHome), be_away: pct(beAway),
  ml_edge_home: pct(mlEdgeHome), ml_edge_away: pct(mlEdgeAway),
  fair_ml_home: fairML(pHome), fair_ml_away: fairML(pAway),
  ev_spread_home: r2(evSpreadHome), ev_spread_away: r2(evSpreadAway), ev_ml_home: r2(evMlHome), ev_ml_away: r2(evMlAway),
  best_side, best_market, best_price, best_ev_per_100: best_ev,
  best_bet_str, best_bet_edge_pct, best_bet_ev_per_100, best_bet_side, best_bet_market, best_bet_price,
  model_win_prob: pct(bestWinProb != null ? bestWinProb : pHome),
  bobby_side: best_side, bobby_market: best_market, bobby_price: best_price,
  mv_str: mv_str + NL + 'BOBBY CALL (projected score, from the market): ' + (call_str || 'n/a') + (proj_home_xg != null ? ' [expected goals ' + title(hName) + ' ' + proj_home_xg + ', ' + title(aName) + ' ' + proj_away_xg + ']' : '') + NL + 'LEAN OPTIONS (best price): ' + (lean_options.join(' | ') || 'n/a'),
  fair_source, book_fair_home: pct(bookFairHome), kalshi_fair_home: pct(kFairHome),
  engine_version: 'nhl-mv-v3-market-anchored', MODEL_WEIGHT,
  game_started: gameStarted, proj_home, proj_away, proj_home_xg, proj_away_xg, proj_total_used: totalUsed, call_str, lean_options, is_play,
  verdict_tier: verdict, headline_bet, headline_str, bobby_pct, breakeven_pct, edge_pct_head, edge_meter: emeter(edge_pct_head), headline_price, headline_venue, kalshi_factor, triggers_str,
} }];
