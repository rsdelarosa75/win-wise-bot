// ===== Market Value (NCAAB v3) — MARKET-ANCHORED (deterministic) — computed BEFORE the LLM.
// The LLM may NOT recompute or contradict these numbers. Home perspective throughout.
//
// Men's college basketball, cloned from the NBA v3 engine. Prices from the market
// (consensus devigged book across all books, blended with liquid Kalshi); edges
// come only from line shopping or a liquid Kalshi disagreement. Same engine as
// NFL/NCAAFB/NBA v3. No power ratings (MODEL_WEIGHT stays 0).
const SD = 11.0;            // college basketball final-margin standard deviation (points)
const MODEL_WEIGHT = 0;     // 0..1 pull toward the power-rating margin (backtest: no signal)
const KALSHI_WEIGHT = 0.5;  // share of liquid Kalshi in the fair price (rest = devigged book)
const TIER = { strong: 4.0, edge: 2.0, slight: 0.75 }; // win-prob pts above break-even
// Longshot moneylines (+400 or longer): a small edge on a ~15% chance is noise,
// so they need at least the EDGE tier to count. SLIGHT VALUE is off for them.
const LONGSHOT_ML = 400;

function normInv(p) { // Acklam
  const a=[-39.69683028665376,220.9460984245205,-275.9285104469687,138.357751867269,-30.66479806614716,2.506628277459239];
  const b=[-54.47609879822406,161.5858368580409,-155.6989798598866,66.80131188771972,-13.28068155288572];
  const c=[-0.007784894002430293,-0.3223964580411365,-2.400758277161838,-2.549732539343734,4.374664141464968,2.938163982698783];
  const d=[0.007784695709041462,0.3224671290700398,2.445134137142996,3.754408661907416];
  const q0 = Math.min(0.999, Math.max(0.001, p)), pl = 0.02425;
  if (q0 < pl) { const q=Math.sqrt(-2*Math.log(q0)); return (((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5])/((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1); }
  if (q0 > 1-pl) { const q=Math.sqrt(-2*Math.log(1-q0)); return -(((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5])/((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1); }
  const q=q0-0.5, r=q*q;
  return (((((a[0]*r+a[1])*r+a[2])*r+a[3])*r+a[4])*r+a[5])*q/(((((b[0]*r+b[1])*r+b[2])*r+b[3])*r+b[4])*r+1);
}

function erf(x) { // Abramowitz & Stegun 7.1.26
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return x >= 0 ? y : -y;
}
const normCdf = z => 0.5 * (1 + erf(z / Math.SQRT2));
const imp = o => o > 0 ? 100 / (o + 100) : Math.abs(o) / (Math.abs(o) + 100);
const payout100 = o => o > 0 ? o : 10000 / Math.abs(o);
const fairML = p => (p == null || p <= 0 || p >= 1) ? null : (p >= 0.5 ? Math.round(-100 * p / (1 - p)) : Math.round(100 * (1 - p) / p));
const pct = x => x == null ? null : Math.round(x * 1000) / 10;
const r2  = x => x == null ? null : Math.round(x * 100) / 100;
const r1  = x => x == null ? null : Math.round(x * 10) / 10;
const sg  = n => (n != null && n > 0 ? '+' : '') + n;

let ml = {}, mo = {}, fx = null;
try { mo = $('Match Odds').first().json || {}; } catch (e) {}
// Orientation follows the Odds API event (its home/away), so prices never get flipped.
const hName = mo.odds_home_team || (fx ? fx.home_team_name : 'Home');
const aName = mo.odds_away_team || (fx ? fx.away_team_name : 'Away');

const ratings_available = !!ml.model_available;   // power ratings: context only in v3
const rating_spread = (ml.model_spread != null && !isNaN(ml.model_spread)) ? parseFloat(ml.model_spread) : null; // home spread, neg = home fav

// v3: bet at the BEST price across books (line shopping); fall back to the single book.
const has = v => v != null && v !== '' && !isNaN(parseFloat(v));
const pick = (a, b) => has(a) ? a : b;
const bHomeSpread   = has(pick(mo.best_home_spread, mo.book_home_spread)) ? parseFloat(pick(mo.best_home_spread, mo.book_home_spread)) : null;
const bAwaySpread   = has(pick(mo.best_away_spread, mo.book_away_spread)) ? parseFloat(pick(mo.best_away_spread, mo.book_away_spread)) : null;
const bHomeSpreadPx = has(pick(mo.best_home_spread_price, mo.book_home_spread_price)) ? parseInt(pick(mo.best_home_spread_price, mo.book_home_spread_price), 10) : -110;
const bAwaySpreadPx = has(pick(mo.best_away_spread_price, mo.book_away_spread_price)) ? parseInt(pick(mo.best_away_spread_price, mo.book_away_spread_price), 10) : -110;
const bHomeML = has(pick(mo.best_home_ml, mo.book_home_ml)) ? parseInt(pick(mo.best_home_ml, mo.book_home_ml), 10) : null;
const bAwayML = has(pick(mo.best_away_ml, mo.book_away_ml)) ? parseInt(pick(mo.best_away_ml, mo.book_away_ml), 10) : null;
// consensus (median across books) is the market's fair line
const consensusSpreadHome = has(mo.consensus_home_spread) ? parseFloat(mo.consensus_home_spread) : bHomeSpread;
const booksCount = has(mo.books_count) ? parseInt(mo.books_count, 10) : 1;


let fairHome = null, fairAway = null, beHome = null, beAway = null;
if (bHomeML != null && bAwayML != null) {
  const rh = imp(bHomeML), ra = imp(bAwayML), s = rh + ra;
  if (s > 0) { fairHome = rh / s; fairAway = ra / s; }
  beHome = rh; beAway = ra;
}

// ---------- FAIR PRICE (market-anchored) ----------
let kHomePct=null,kAwayPct=null,kAskHome=null,kAskAway=null,kLiquid=false,kAvail=false,kSuspect=false;
const KALSHI_MIN_VOLUME = 10000; // contracts; thinner markets don't move the fair price
try {
  const mk = $('Match Kalshi Teams').first().json;
  const ke = mk && mk.kalshi_available ? mk.kalshi_edge : null;
  if (ke) {
    const n = s => (s || '').toLowerCase();
    const nickOf = s => n(s).trim().split(/\s+/).pop();
    // the yes leg is usually the home team; flip if Kalshi's yes side is the away team
    // Trust the matcher's explicit orientation; name-guessing fails for Iowa vs Iowa State.
    // Orient Kalshi against the ODDS API's home/away (hName/aName), never against the order the
    // user typed: Match Kalshi Teams runs before Match Odds, so its yes_is_home is relative to the
    // typed order and flips whenever the home team is typed first. College names need the same
    // normalization as Match Odds ("Iowa St." = "Iowa State", "Miami (OH)").
    const cn = s => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/&/g, ' and ').replace(/[^a-z0-9 ]/g, ' ').replace(/\bsaint\b/g, 'st').replace(/\bstate\b/g, 'st')
      .replace(/\s+/g, ' ').trim();
    const sim = (k, t) => { // how well Kalshi's label k names team t (Odds API full name)
      const a = cn(k), b = cn(t);
      if (!a || !b) return 0;
      if (a === b) return 3;
      if (b.startsWith(a + ' ')) return 2;                       // "iowa st" vs "iowa st cyclones"
      const A = new Set(a.split(' ')), B = new Set(b.split(' '));
      let inter = 0; A.forEach(w => { if (B.has(w)) inter++; });
      return inter / (A.size + B.size - inter);                    // token overlap, 0..1
    };
    const sYesHome = sim(ke.yes_team, hName) + sim(ke.no_team, aName);
    const sYesAway = sim(ke.yes_team, aName) + sim(ke.no_team, hName);
    if (Math.abs(sYesHome - sYesAway) < 0.5) throw new Error('kalshi orientation unclear'); // skip Kalshi, never guess
    const yesIsHome = sYesHome > sYesAway;
    const yes = parseFloat(ke.yes_implied_pct), no = parseFloat(ke.no_implied_pct);
    if (!isNaN(yes) && !isNaN(no)) {
      kAvail = true;
      kHomePct = yesIsHome ? yes : no; kAwayPct = yesIsHome ? no : yes;
      kAskHome = 100 - kAwayPct; kAskAway = 100 - kHomePct; // buy cost = 100 minus the other side's bid
      kLiquid = parseFloat(ke.volume || 0) >= KALSHI_MIN_VOLUME;
    }
  }
} catch(e){}

// 1) consensus devigged book (median across books); if no moneyline, back it out of the spread
if (has(mo.consensus_home_fair)) { fairHome = parseFloat(mo.consensus_home_fair); fairAway = 1 - fairHome; }
let bookFairHome = fairHome;
if (bookFairHome == null && consensusSpreadHome != null) bookFairHome = normCdf(-consensusSpreadHome / SD);
// 2) blend liquid Kalshi (normalized mid) into the fair price
let kFairHome = null;
if (kLiquid && !isNaN(kHomePct) && !isNaN(kAwayPct) && kHomePct + kAwayPct > 0) kFairHome = kHomePct / (kHomePct + kAwayPct);
let pHome = null, pAway = null, fair_source = 'none';
if (bookFairHome != null) {
  pHome = kFairHome != null ? (1 - KALSHI_WEIGHT) * bookFairHome + KALSHI_WEIGHT * kFairHome : bookFairHome;
  fair_source = kFairHome != null ? 'book+kalshi' : 'book';
} else if (kFairHome != null) { pHome = kFairHome; fair_source = 'kalshi'; }
// 3) optional pull toward the power ratings (off by default)
if (pHome != null && MODEL_WEIGHT > 0 && ratings_available && rating_spread != null) {
  const mktMargin = SD * normInv(pHome), ratMargin = -rating_spread;
  pHome = normCdf((mktMargin + MODEL_WEIGHT * (ratMargin - mktMargin)) / SD);
}
if (pHome != null) pAway = 1 - pHome;
const model_available = pHome != null;          // "model" == fair price from here on
const injury_driven = false;                     // QB news is priced by the market; LLM may flag, not tier
// Fair home spread: start from the BOOK SPREAD (moneyline->points via a normal curve
// is wrong for big favorites), and only shift it by how far the fair price moved
// off the devigged book (e.g. Kalshi disagreeing).
let model_spread = null;
if (pHome != null) {
  if (consensusSpreadHome != null) {
    const shift = bookFairHome != null ? SD * (normInv(pHome) - normInv(bookFairHome)) : 0;
    model_spread = consensusSpreadHome - shift;
  } else model_spread = -SD * normInv(pHome);
}

const mlEdgeHome = (pHome != null && beHome != null) ? (pHome - beHome) : null;
const mlEdgeAway = (pAway != null && beAway != null) ? (pAway - beAway) : null;

let pCoverHome = null, pCoverAway = null;
if (model_available && model_spread != null && bHomeSpread != null) pCoverHome = normCdf(((-model_spread) + bHomeSpread) / SD);
if (model_available && model_spread != null && bAwaySpread != null) pCoverAway = normCdf((model_spread + bAwaySpread) / SD);

const evSpreadHome = (pCoverHome != null) ? (pCoverHome * payout100(bHomeSpreadPx) - (1 - pCoverHome) * 100) : null;
const evSpreadAway = (pCoverAway != null) ? (pCoverAway * payout100(bAwaySpreadPx) - (1 - pCoverAway) * 100) : null;
const evMlHome = (pHome != null && bHomeML != null) ? (pHome * payout100(bHomeML) - (1 - pHome) * 100) : null;
const evMlAway = (pAway != null && bAwayML != null) ? (pAway * payout100(bAwayML) - (1 - pAway) * 100) : null;

let best_side = null, best_market = null, best_price = null, best_ev = null;
if (model_available && !injury_driven) {
  const opts = [
    { side: hName, market: 'spread', price: bHomeSpreadPx, ev: evSpreadHome },
    { side: aName, market: 'spread', price: bAwaySpreadPx, ev: evSpreadAway },
    { side: hName, market: 'moneyline', price: bHomeML, ev: evMlHome },
    { side: aName, market: 'moneyline', price: bAwayML, ev: evMlAway },
  ].filter(o => o.ev != null && o.price != null);
  if (opts.length) { opts.sort((a, b) => b.ev - a.ev); const b = opts[0]; best_side = b.side; best_market = b.market; best_price = b.price; best_ev = r2(b.ev); }
}
const bestWinProb = best_side === hName ? pHome : best_side === aName ? pAway : null;

let ml_value_side = null, ml_value_edge = null, ml_value_price = null, ml_value_model = null, ml_value_be = null;
if (mlEdgeHome != null || mlEdgeAway != null) {
  if ((mlEdgeHome == null ? -9 : mlEdgeHome) >= (mlEdgeAway == null ? -9 : mlEdgeAway)) { ml_value_side = hName; ml_value_edge = mlEdgeHome; ml_value_price = bHomeML; ml_value_model = pHome; ml_value_be = beHome; }
  else { ml_value_side = aName; ml_value_edge = mlEdgeAway; ml_value_price = bAwayML; ml_value_model = pAway; ml_value_be = beAway; }
}

// Moneyline price at which each side clears the EDGE tier vs the fair price.
const trigML = p => (p == null || p - TIER.edge / 100 <= 0.01) ? null : fairML(p - TIER.edge / 100);
const trig_home = trigML(pHome), trig_away = trigML(pAway);

const P = x => pct(x) == null ? 'n/a' : pct(x) + '%';
const bestNote = best_side
  ? ('If you have to play this game: ' + best_side + ' ' + best_market + ' ' + sg(best_price) + ' (EV ' + sg(best_ev) + ' per $100, model ' + P(bestWinProb) + ')')
  : 'no side — model invalid';
const NL = String.fromCharCode(10);
const mv_str = [
  'FAIR WIN PROB (market-anchored, source ' + fair_source + '): ' + hName + ' ' + P(pHome) + ' | ' + aName + ' ' + P(pAway) +
    ' [book devig ' + P(bookFairHome) + ' home' + (kFairHome != null ? ', Kalshi ' + P(kFairHome) + ' home, weight ' + KALSHI_WEIGHT : ', no liquid Kalshi') + ']',
  'SPREAD COVER PROB: ' + hName + ' ' + (bHomeSpread != null ? sg(bHomeSpread) : 'n/a') + ' -> ' + P(pCoverHome) + ' | ' + aName + ' ' + (bAwaySpread != null ? sg(bAwaySpread) : 'n/a') + ' -> ' + P(pCoverAway),
  'BEST PRICES (line shopping across ' + booksCount + ' books): ' + hName + ' ML ' + (bHomeML != null ? sg(bHomeML) + ' @ ' + (mo.best_home_ml_book || bookName) : 'n/a') + ' | ' + aName + ' ML ' + (bAwayML != null ? sg(bAwayML) + ' @ ' + (mo.best_away_ml_book || bookName) : 'n/a'),
  'CONSENSUS DEVIGGED BOOK (fair): ' + hName + ' ' + P(fairHome) + ' | ' + aName + ' ' + P(fairAway),
  'MONEYLINE: ' + hName + ' ' + (bHomeML != null ? sg(bHomeML) : 'n/a') + ' (break-even ' + P(beHome) + ', model ' + P(pHome) + ', edge ' + (pct(mlEdgeHome) == null ? 'n/a' : sg(pct(mlEdgeHome)) + '%') + ', fair ' + (fairML(pHome) == null ? 'n/a' : sg(fairML(pHome))) + ') | ' + aName + ' ' + (bAwayML != null ? sg(bAwayML) : 'n/a') + ' (break-even ' + P(beAway) + ', model ' + P(pAway) + ', edge ' + (pct(mlEdgeAway) == null ? 'n/a' : sg(pct(mlEdgeAway)) + '%') + ', fair ' + (fairML(pAway) == null ? 'n/a' : sg(fairML(pAway))) + ')',
  'EV PER $100: ' + hName + ' spread ' + (evSpreadHome == null ? 'n/a' : sg(r2(evSpreadHome))) + ' | ' + aName + ' spread ' + (evSpreadAway == null ? 'n/a' : sg(r2(evSpreadAway))) + ' | ' + hName + ' ML ' + (evMlHome == null ? 'n/a' : sg(r2(evMlHome))) + ' | ' + aName + ' ML ' + (evMlAway == null ? 'n/a' : sg(r2(evMlAway))),
  'BEST EV OPTION: ' + bestNote,
  'LINE TRIGGERS (moneyline): ' + hName + ' becomes a play at ' + (trig_home == null ? 'n/a' : sg(trig_home)) + ' or better; ' + aName + ' at ' + (trig_away == null ? 'n/a' : sg(trig_away)) + ' or better',
].join(NL);

// ---------- Layer-1 headline (deterministic) ----------
const KFEE = a => Math.min(0.035, 0.07*a*(1-a));
const amFromCost = c => (c<=0||c>=1)?null:(c>=0.5?Math.round(-100*c/(1-c)):Math.round(100*(1-c)/c));
const impFromAm = o => o>0?100/(o+100):Math.abs(o)/(Math.abs(o)+100);
const bobbyIsHome = best_side===hName, bobbyIsAway = best_side===aName;
let headline_price=null, headline_venue=null, breakeven=null, bobbyProb=null, headline_line=null;
if (best_side && best_market==='moneyline') {
  const bookML = bobbyIsHome?bHomeML:bAwayML; bobbyProb = bobbyIsHome?pHome:pAway;
  const bookImp = bookML!=null?impFromAm(bookML):null;
  const askP = bobbyIsHome?kAskHome:kAskAway;
  let kNetImp=null,kNetAm=null; if (askP!=null && kLiquid) { const a=askP/100, cost=a+KFEE(a); kNetImp=cost; kNetAm=amFromCost(cost); }
  if (bookImp!=null && (kNetImp==null || bookImp<=kNetImp)) { headline_price=bookML; headline_venue='book'; breakeven=bookImp; }
  else if (kNetImp!=null) { headline_price=kNetAm; headline_venue='Kalshi'; breakeven=kNetImp; }
} else if (best_side && best_market==='spread') {
  const spPx = bobbyIsHome?bHomeSpreadPx:bAwaySpreadPx; bobbyProb = bobbyIsHome?pCoverHome:pCoverAway;
  headline_price=spPx; headline_venue='book'; breakeven = spPx!=null?impFromAm(spPx):null;
  headline_line = bobbyIsHome?bHomeSpread:bAwaySpread;
}
const edgePctHead = (bobbyProb!=null && breakeven!=null) ? (bobbyProb - breakeven)*100 : null;
let verdict = 'NO EDGE';
const gameStarted = mo.game_started === true;
if (gameStarted || !model_available) verdict='STAY AWAY';
else if (!best_side || edgePctHead == null || best_ev == null || best_ev <= 0) verdict='NO EDGE';
else {
  const e = edgePctHead;
  const longshot = best_market === 'moneyline' && headline_price != null && headline_price >= LONGSHOT_ML;
  const minPlay = longshot ? TIER.edge : TIER.slight;
  verdict = e >= TIER.strong ? 'STRONG EDGE' : e >= TIER.edge ? 'EDGE DETECTED' : e >= minPlay ? 'SLIGHT VALUE' : 'NO EDGE';
}
const BANNER_EMOJI = { 'STRONG EDGE':'🔥','EDGE DETECTED':'✅','SLIGHT VALUE':'🧭','NO EDGE':'⚪','STAY AWAY':'🛑' };
const emeter = e => { if (e==null) return '\u25B1\u25B1\u25B1\u25B1\u25B1'; const n = e<1?0:e<2.5?1:e<4?2:e<6?3:e<9?4:5; return '\u25B0'.repeat(n)+'\u25B1'.repeat(5-n); };
// College: use the full team name. A last word ("Heels", "Wildcats") is ambiguous.
const nick = s => (s || '').trim().toUpperCase();
let bookName = mo.odds_book || 'book';
const sideBook = best_market==='moneyline' ? (bobbyIsHome ? mo.best_home_ml_book : mo.best_away_ml_book) : (bobbyIsHome ? mo.best_home_spread_book : mo.best_away_spread_book);
const venueLabel = headline_venue==='Kalshi' ? 'Kalshi' : (sideBook || bookName);
let betCore=''; if (best_market==='moneyline') betCore = nick(best_side)+' ML'+(headline_price!=null?' '+sg(headline_price):''); else if (best_market==='spread') betCore = nick(best_side)+(headline_line!=null?' '+sg(headline_line):'')+(headline_price!=null?' ('+sg(headline_price)+')':''); /* price shown so CLV can grade it */ else betCore = nick(best_side)+' '+(best_market||'');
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
    { side: hName, market: 'spread', price: bHomeSpreadPx, line: bHomeSpread, book: mo.best_home_spread_book, ev: evSpreadHome, edgePct: (pCoverHome != null && bHomeSpreadPx != null) ? (pCoverHome - impFromAm(bHomeSpreadPx)) * 100 : null },
    { side: aName, market: 'spread', price: bAwaySpreadPx, line: bAwaySpread, book: mo.best_away_spread_book, ev: evSpreadAway, edgePct: (pCoverAway != null && bAwaySpreadPx != null) ? (pCoverAway - impFromAm(bAwaySpreadPx)) * 100 : null },
    { side: hName, market: 'moneyline', price: bHomeML, line: null, book: mo.best_home_ml_book, ev: evMlHome, edgePct: mlEdgeHome != null ? mlEdgeHome * 100 : null },
    { side: aName, market: 'moneyline', price: bAwayML, line: null, book: mo.best_away_ml_book, ev: evMlAway, edgePct: mlEdgeAway != null ? mlEdgeAway * 100 : null },
  ].filter(o => o.ev != null && o.price != null && !(o.market === 'moneyline' && (o.price >= LONGSHOT_ML || o.price < BEST_BET_MAX_FAV)));
  if (bbOpts.length) {
    const maxEv = Math.max(...bbOpts.map(o => o.ev));
    const nearTop = bbOpts.filter(o => maxEv - o.ev <= 0.25);        // tie within 0.25 of the best EV
    const spreadNearTop = nearTop.filter(o => o.market === 'spread');
    const pool = spreadNearTop.length ? spreadNearTop : nearTop;      // on a tie, prefer the spread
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
if (kAvail && kLiquid && best_side) { const kB = bobbyIsHome?kHomePct:kAwayPct; const bookB = bobbyIsHome?pct(fairHome):pct(fairAway); if (kB!=null && bookB!=null) { const d = kB - bookB; if (d >= 1.5) kalshi_factor = '\u2705 Kalshi sides with Bobby \u2014 ' + best_side + ' ' + kB.toFixed(1) + '% vs book ' + bookB.toFixed(1) + '% (liquid)'; else if (d <= -1.5) kalshi_factor = '\u26A0\uFE0F Kalshi leans against the pick \u2014 ' + best_side + ' ' + kB.toFixed(1) + '% vs book ' + bookB.toFixed(1) + '% (liquid)'; else kalshi_factor = '\uD83D\uDCC8 Kalshi matches the books (' + kB.toFixed(1) + '%): no extra signal'; } }
const triggers_str = (trig_home!=null || trig_away!=null) ? [trig_home!=null ? nick(hName) + ' ML ' + sg(trig_home) + ' or better' : null, trig_away!=null ? nick(aName) + ' ML ' + sg(trig_away) + ' or better' : null].filter(Boolean).join(' \u00B7 ') : 'n/a';

// ---------- v4: BOBBY'S CALL (projected score) + LEAN options ----------
// Score = market margin and total split down the middle. Deterministic; the LLM
// may not change it. Lean options = each side's spread at its best price.
const DEFAULT_TOTAL = 145;
const totalUsed = has(mo.consensus_total) ? parseFloat(mo.consensus_total) : DEFAULT_TOTAL;
let proj_home = null, proj_away = null, call_str = null;
if (model_spread != null) {
  const margin = -model_spread;                       // + = home by that many
  proj_home = Math.round((totalUsed + margin) / 2);
  proj_away = Math.round((totalUsed - margin) / 2);
  if (proj_home === proj_away) { if (margin >= 0) proj_home += 1; else proj_away += 1; } // no ties
  const homeWins = proj_home > proj_away;
  const w = homeWins ? hName : aName, l = homeWins ? aName : hName;
  const ws = homeWins ? proj_home : proj_away, ls = homeWins ? proj_away : proj_home;
  call_str = w + ' ' + ws + ', ' + l + ' ' + ls +   // college: full team names, as listed
    (has(mo.consensus_total) ? '' : ' (no total posted; league-average total used)');
}
const fmtSpread = (team, pt, px, book) => (pt == null ? null : nick(team) + ' ' + sg(pt) + ' (' + sg(px) + (book ? ' · ' + book : '') + ')');
const lean_options = [
  fmtSpread(hName, bHomeSpread, bHomeSpreadPx, mo.best_home_spread_book),
  fmtSpread(aName, bAwaySpread, bAwaySpreadPx, mo.best_away_spread_book),
].filter(Boolean);
const is_play = ['STRONG EDGE', 'EDGE DETECTED', 'SLIGHT VALUE'].includes(verdict);
if (gameStarted) { call_str = null; lean_options.length = 0; } // in-game prices: no pregame call or lean

return [{ json: {
  market_value_available: model_available && !injury_driven,
  SD,
  model_win_prob_home: pct(pHome), model_win_prob_away: pct(pAway),
  cover_prob_home: pct(pCoverHome), cover_prob_away: pct(pCoverAway),
  devig_home: pct(fairHome), devig_away: pct(fairAway),
  be_home: pct(beHome), be_away: pct(beAway),
  ml_edge_home: pct(mlEdgeHome), ml_edge_away: pct(mlEdgeAway),
  fair_ml_home: fairML(pHome), fair_ml_away: fairML(pAway),
  ev_spread_home: r2(evSpreadHome), ev_spread_away: r2(evSpreadAway), ev_ml_home: r2(evMlHome), ev_ml_away: r2(evMlAway),
  best_side, best_market, best_price, best_ev_per_100: best_ev,
  best_bet_str, best_bet_edge_pct, best_bet_ev_per_100, best_bet_side, best_bet_market, best_bet_price,
  ml_value_side, ml_value_edge: pct(ml_value_edge), ml_value_price, ml_value_model: pct(ml_value_model), ml_value_be: pct(ml_value_be),
  trigger_home_spread: trig_home, trigger_away_spread: trig_away,
  model_win_prob: pct(bestWinProb != null ? bestWinProb : pHome),
  ml_edge_pct: pct(ml_value_edge),
  bobby_side: best_side, bobby_market: best_market, bobby_price: best_price,
  mv_str: mv_str + NL + 'BOBBY CALL (projected score, from the market): ' + (call_str || 'n/a') + NL + 'LEAN OPTIONS (spread at best price): ' + (lean_options.join(' | ') || 'n/a'),
  fair_source, book_fair_home: pct(bookFairHome), kalshi_fair_home: pct(kFairHome), rating_spread_context: rating_spread,
  engine_version: 'ncaab-mv-v3-market-anchored',
  game_started: gameStarted, proj_home, proj_away, proj_total_used: totalUsed, call_str, lean_options, is_play,
  verdict_tier: verdict, headline_bet, headline_str, bobby_pct, breakeven_pct, edge_pct_head, edge_meter: emeter(edge_pct_head), headline_price, headline_venue, kalshi_factor, triggers_str,
} }];
