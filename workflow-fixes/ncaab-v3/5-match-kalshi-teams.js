// ===== Match Kalshi Teams (NCAAB) — strict, college-safe.
// The NBA version matches on any shared word > 3 letters. In college that pairs
// "Carolina" with North Carolina / South Carolina / NC Central and "Iowa" with
// Iowa / Iowa State, and a wrong market would feed a fake price into the fair line.
// Here each team must match one side of a Kalshi game (normalized school name,
// same aliases as Match Odds), the two sides are paired as a unit, and the
// result says explicitly which side is home (yes_is_home).
const items = $input.all();
const awayRaw = $('Parse Teams').item.json.away_team || '';
const homeRaw = $('Parse Teams').item.json.home_team || '';

const norm0 = s => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/&/g, ' and ').replace(/[^a-z0-9 ]/g, ' ').replace(/\bsaint\b/g, 'st').replace(/\bstate\b/g, 'st')
  .replace(/\s+/g, ' ').trim();
const ALIAS = {
  'unc': 'north carolina', 'carolina': 'north carolina', 'tar heels': 'north carolina',
  'pitt': 'pittsburgh', 'cuse': 'syracuse', 'zags': 'gonzaga', 'nova': 'villanova',
  'uk': 'kentucky', 'ku': 'kansas', 'k st': 'kansas st', 'msu': 'michigan st', 'osu': 'ohio st',
  'miss st': 'mississippi st', 'fsu': 'florida st', 'nc central': 'north carolina central',
  'uva': 'virginia', 'vt': 'virginia tech', 'gw': 'george washington', 'wazzu': 'washington st',
  'miami fl': 'miami', 'miami florida': 'miami', 'the u': 'miami', 'miami hurricanes': 'miami',
  'miami ohio': 'miami oh', 'miami of ohio': 'miami oh', 'smc': 'st marys',
};
const norm = s => { const n = norm0(s); return ALIAS[n] || n; };

// 3 = same school; 2 = one name is the other plus a mascot ("duke" vs "duke blue devils"); else 0.
// A different school that merely starts the same ("iowa" vs "iowa st") is told apart by the pairing below.
const MASCOT_OK = s => !/^(st|tech|a and m|central|southern|northern|eastern|western|international|christian|baptist|state|oh|fl|chicago|kentucky|tennessee|texas)\b/.test(s);
function score(want, side) {
  const a = norm(want), b = norm(side);
  if (!a || !b) return 0;
  if (a === b) return 3;
  if (b.startsWith(a + ' ') && MASCOT_OK(b.slice(a.length + 1))) return 2;
  if (a.startsWith(b + ' ') && MASCOT_OK(a.slice(b.length + 1))) return 2;
  return 0;
}

// Prefer the meeting on the requested date (teams can play twice a season).
let targetDate = '';
try { targetDate = ((($('Webhook').first().json.body) || {}).targetDate || '').slice(0, 10); } catch (e) {}
const etDate = ms => { try { return new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }); } catch (e) { return ''; } };
const nextDay = d => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };

let kalshiEdge = null, kalshiStatus = 'no NCAAB markets cached';
try {
  const markets = items[0]?.json?.data?.markets;
  if (Array.isArray(markets) && markets.length && awayRaw && homeRaw) {
    // Group the two team markets of each game.
    const events = new Map();
    for (const m of markets) {
      const key = m.event_ticker || m.ticker;
      if (!events.has(key)) events.set(key, []);
      events.get(key).push(m);
    }
    let best = null;
    for (const [key, ms] of events) {
      const sides = [...new Set(ms.flatMap(m => [m.yes_sub_title, m.no_sub_title]).filter(Boolean))];
      if (sides.length !== 2) continue;
      const [s1, s2] = sides;
      const straight = [score(awayRaw, s1), score(homeRaw, s2)];
      const swapped = [score(awayRaw, s2), score(homeRaw, s1)];
      const [pair, awaySide, homeSide] = (straight[0] + straight[1] >= swapped[0] + swapped[1]) ? [straight, s1, s2] : [swapped, s2, s1];
      if (Math.min(...pair) < 2) continue;
      const close = Math.min(...ms.map(m => new Date(m.close_time || m.expected_expiration_time || 0).getTime()).filter(Boolean));
      let total = pair[0] + pair[1];
      if (targetDate && [targetDate, nextDay(targetDate)].includes(etDate(close))) total += 10; // markets close after the game
      if (!best || total > best.total || (total === best.total && close < best.close)) best = { key, ms, total, close, awaySide, homeSide };
      else if (total === best.total && close === best.close) best.ambiguous = true;
    }
    if (!best) kalshiStatus = 'no Kalshi game matched both teams';
    else if (best.ambiguous) kalshiStatus = 'ambiguous Kalshi match: skipped';
    else {
      // Home/away is already correct from the pairing above (it matched Kalshi's two
      // labels against the Odds API's away/home strings) -- no need to parse Kalshi's
      // title text, which is just "<Team> wins", not "<Away> at <Home>" as previously assumed.
      // (That assumption left yes_is_home null on every real market, which then fell
      // through to a plain .toLowerCase() name check with no "State"/"St." normalization --
      // flipping orientation for every "State" school once its market got liquid enough
      // to blend, e.g. Ohio State, Michigan State, Florida State, Colorado State.)
      const homeMarket = best.ms.find(m => m.yes_sub_title === best.homeSide) || best.ms[0];
      const yesIsHome = homeMarket.yes_sub_title === best.homeSide;
      const awayLabel = yesIsHome ? best.awaySide : best.homeSide;
      const yesDollars = homeMarket.yes_bid_dollars ?? homeMarket.last_price_dollars ?? null;
      const noDollars = homeMarket.no_bid_dollars ?? null;
      if (yesDollars !== null) {
        const yesProb = parseFloat(yesDollars) * 100;
        const noProb = noDollars !== null ? parseFloat(noDollars) * 100 : 100 - yesProb;
        kalshiEdge = {
          market: homeMarket.title, ticker: homeMarket.ticker,
          yes_team: homeMarket.yes_sub_title || best.homeSide,
          no_team: awayLabel,
          yes_is_home: yesIsHome,
          yes_implied_pct: yesProb.toFixed(1), no_implied_pct: noProb.toFixed(1),
          yes_bid_dollars: parseFloat(yesDollars).toFixed(2),
          no_bid_dollars: noDollars !== null ? parseFloat(noDollars).toFixed(2) : null,
          volume: parseFloat(homeMarket.volume_fp ?? homeMarket.volume ?? 0).toFixed(0),
          open_interest: parseFloat(homeMarket.open_interest_fp ?? homeMarket.open_interest ?? 0).toFixed(0),
          last_updated: homeMarket.updated_time ?? null,
        };
        kalshiStatus = 'matched';
      }
    }
  }
} catch (e) { kalshiStatus = 'cache read error'; }

return [{ json: { ...(items[0]?.json || {}), kalshi_edge: kalshiEdge, kalshi_available: kalshiEdge !== null, kalshi_status: kalshiStatus } }];
