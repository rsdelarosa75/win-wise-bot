// Parse Bobby's PICK_JSON footer (tier/pick_type/side/confidence) and merge the
// deterministic model, odds, and Kalshi fields into a single pick_log row.
const content = (() => { try { return $('Bobby Vegas Analysis').first().json.message.content || ''; } catch (e) { return ''; } })();

let footer = {};
const m = content.match(/PICK_JSON:\s*(\{[\s\S]*?\})\s*$/);
if (m) { try { footer = JSON.parse(m[1]); } catch (e) {} }

const pt = $('Parse Teams').first().json;
const wh = $('Webhook').first().json.body ?? $('Webhook').first().json;
let ml = {}; try { ml = $('NFL Model Line').first().json || {}; } catch (e) {}
let mo = {}; try { mo = $('Match NFL Odds').first().json || {}; } catch (e) {}
let fx = null; try { fx = $('NFL Match Fixture').first().json.fixture; } catch (e) {}
let ke = null; try { const mk = $('Match Kalshi Teams').first().json; if (mk.kalshi_available) ke = mk.kalshi_edge; } catch (e) {}
let mv = {}; try { mv = $('Market Value').first().json || {}; } catch (e) {}
let kalshi_status = null; try { kalshi_status = $('Match Kalshi Teams').first().json.kalshi_status || null; } catch (e) {}

// v3: the ENGINE sets the tier and the side (Market Value, market-anchored).
// The LLM's footer can't promote a pass into a play.
const TIER_MAP = { 'STRONG EDGE': 'Strong Play', 'EDGE DETECTED': 'Lean', 'SLIGHT VALUE': 'Lean', 'NO EDGE': 'Fair Line', 'STAY AWAY': 'Stay Away' };
const engineTier = TIER_MAP[mv.verdict_tier] || null;
const enginePlay = ['STRONG EDGE', 'EDGE DETECTED', 'SLIGHT VALUE'].includes(mv.verdict_tier);
if (engineTier) {
  // LLM may only DOWNGRADE (e.g. late QB news) — never upgrade.
  const rank = { 'strong play': 3, 'lean': 2, 'fair line': 1, 'stay away': 0 };
  const llm = (footer.tier || '').toLowerCase().replace(/\s*\(.*$/, '').trim();
  footer.tier = (llm in rank && rank[llm] < rank[engineTier.toLowerCase()]) ? footer.tier.replace(/\s*\(.*$/, '') : engineTier;
  const stillPlay = enginePlay && ['strong play', 'lean'].includes(footer.tier.toLowerCase());
  footer.side = stillPlay ? mv.bobby_side : 'none';
  footer.pick_type = stillPlay ? mv.bobby_market : 'none';
}
const side = footer.side && footer.side !== 'none' ? footer.side : null;
const pick_type = footer.pick_type || null;

// Deterministic tier overrides (strongest first):
//  - injury_driven (>5 pt edge toward a team missing its starting QB) -> Stay Away
//  - early-season cap (>5 pt edge in weeks 1-6, no Kalshi) -> Strong Play down to Lean
const early_uncertainty = false; // v3: ratings no longer drive tiers
const injury_driven = false;     // v3: QB news is priced by the market
let tier = footer.tier || null;
const norm0 = t => (t || '').toLowerCase().replace(/\s+/g, ' ').trim();
if (injury_driven) tier = 'Stay Away';
else if (early_uncertainty && norm0(tier) === 'strong play') tier = 'Lean';
const norm = s => (s || '').toLowerCase();
const sideIsHome = () => fx && fx.home_team_name && side && norm(side).includes(norm(fx.home_team_name));
const sideIsAway = () => fx && fx.away_team_name && side && norm(side).includes(norm(fx.away_team_name));

// line + price at pick from the matched book, per side and bet type
let line_at_pick = null, price_at_pick = null;
if (fx && side) {
  if (pick_type === 'spread') {
    line_at_pick  = sideIsHome() ? mo.book_home_spread : sideIsAway() ? mo.book_away_spread : null;
    price_at_pick = sideIsHome() ? mo.book_home_spread_price : sideIsAway() ? mo.book_away_spread_price : null;
  } else if (pick_type === 'moneyline') {
    price_at_pick = (mv.headline_price != null) ? mv.headline_price : sideIsHome() ? mo.book_home_ml : sideIsAway() ? mo.book_away_ml : null;
  }
}

// devigged sportsbook implied for the picked side
let sportsbook_implied = null;
if (mo.book_home_ml != null && mo.book_away_ml != null) {
  const imp = o => o > 0 ? 100 / (o + 100) : Math.abs(o) / (Math.abs(o) + 100);
  const rh = imp(mo.book_home_ml), ra = imp(mo.book_away_ml), sum = rh + ra;
  if (sum > 0) {
    if (sideIsHome()) sportsbook_implied = Math.round(rh / sum * 1000) / 10;
    else if (sideIsAway()) sportsbook_implied = Math.round(ra / sum * 1000) / 10;
  }
}

let kalshi_implied = null, kalshi_volume = null, gate_passed = null;
if (ke) {
  kalshi_volume = parseFloat(ke.volume); if (isNaN(kalshi_volume)) kalshi_volume = null;
  gate_passed = kalshi_volume != null ? kalshi_volume >= 5000 : null;
  const hp = parseFloat(ke.home_implied_pct), ap = parseFloat(ke.away_implied_pct);
  if (sideIsHome()) kalshi_implied = isNaN(hp) ? null : hp;
  else if (sideIsAway()) kalshi_implied = isNaN(ap) ? null : ap;
}

// ---- deterministic display: the visible tier must equal the logged tier ----
// Rewrite the tier shown in the pick line to the final (possibly capped) tier,
// mark a cap, and strip the machine-readable footer so display == full_response.
const TIERS = 'STRONG PLAY|LEAN|FAIR LINE|STAY AWAY';
let display_content = content;
if (tier) {
  const finalCaps = tier.toUpperCase();
  display_content = display_content.replace(
    new RegExp('(OFFICIAL PLAY[^\\n]*?)(' + TIERS + ')', 'i'),
    (mm, pre) => pre + finalCaps);
  const changed = footer.tier && norm0(footer.tier) !== norm0(tier);
  if (changed) {
    const reason = injury_driven ? 'starting QB out, injury-driven gap' : 'early-season model uncertainty';
    display_content = display_content.replace(
      new RegExp('(OFFICIAL PLAY[^\\n]*?' + finalCaps + ')', 'i'),
      '$1 (capped: ' + reason + ')');
  }
}
display_content = display_content.replace(/\n*PICK_JSON:\s*\{[\s\S]*$/i, '').trimEnd();

// Safety net: strip any leaked internal rule/instruction line so a prompt-template
// bug can never reach the user, regardless of what the LLM echoes.
display_content = display_content
  .split('\n')
  .filter(line => !/^\s*(PRICE|NO-PLAY|NUMBERS|FORMAT) RULE:|Internal guidance|<one option from:/i.test(line))
  .join('\n');

const source    = (wh && wh.test) ? 'test' : 'app';
const game_date = (wh && wh.targetDate) ? wh.targetDate : (fx && fx.gameday) ? fx.gameday : null;
const kickoff   = (fx && fx.gameday && fx.gametime) ? (fx.gameday + 'T' + fx.gametime + ':00Z') : null;
const num = v => (v != null && v !== '' && !isNaN(parseFloat(v))) ? parseFloat(v) : null;

const row = {
  sport: 'NFL',
  away: pt.away_team, home: pt.home_team,
  game_date, kickoff,
  tier,
  early_uncertainty,
  pick_type, side,
  line_at_pick: num(line_at_pick),
  price_at_pick: price_at_pick != null ? parseInt(price_at_pick, 10) : null,
  model_spread: ml.model_spread != null ? ml.model_spread : null,
  book_spread: ml.book_spread != null ? ml.book_spread : null,
  edge_pts: ml.edge_pts != null ? ml.edge_pts : null,
  sportsbook_implied, kalshi_implied, kalshi_volume, gate_passed,
  confidence: footer.confidence || null,
  // deterministic Market Value fields (engine-authoritative; override the LLM)
  game_id: fx ? fx.game_id : null,
  run_at: new Date().toISOString(),
  neutral_site: (ml && ml.neutral_site != null) ? ml.neutral_site : null,
  official_side: side,
  bobby_side: mv.bobby_side != null ? mv.bobby_side : null,
  bobby_market: mv.bobby_market != null ? mv.bobby_market : null,
  bobby_price: mv.bobby_price != null ? parseInt(mv.bobby_price, 10) : null,
  model_win_prob: mv.model_win_prob != null ? mv.model_win_prob : null,
  ml_edge_pct: mv.ml_edge_pct != null ? mv.ml_edge_pct : null,
  best_ev_per_100: mv.best_ev_per_100 != null ? mv.best_ev_per_100 : null,
  kalshi_status,
  model: 'gpt-5',
  prompt_version: 'nfl-v3-market-anchored',
  source,
};

return [{ json: { row, display_content } }];
