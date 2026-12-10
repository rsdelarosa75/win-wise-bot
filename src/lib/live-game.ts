// Live game data for in-game picks: ESPN score/clock, fresh Odds API prices
// for one event, and a local odds history so we can see how a line moved.
import { parseAmerican, devig, probFromSpread, remainingFraction } from '@/lib/live-edge';
import { toLocalYmd } from '@/lib/dates';
import { supabase } from '@/lib/supabase';

const ODDS_SPORT_KEY: Record<string, string> = {
  NBA: 'basketball_nba', NCAAB: 'basketball_ncaab', WNBA: 'basketball_wnba', NHL: 'icehockey_nhl', MLB: 'baseball_mlb',
  NFL: 'americanfootball_nfl', NCAAFB: 'americanfootball_ncaaf', Soccer: 'soccer_fifa_world_cup',
};
const ESPN_PATH: Record<string, string> = {
  NFL: 'football/nfl', NCAAFB: 'football/college-football', NBA: 'basketball/nba',
  NCAAB: 'basketball/mens-college-basketball', WNBA: 'basketball/wnba', NHL: 'hockey/nhl', MLB: 'baseball/mlb',
};
const PREFERRED_BOOKS = ['draftkings', 'fanduel', 'betmgm', 'williamhill_us', 'espnbet'];

// ── team-name matching (Odds API names vs ESPN names) ───────────────────────
const norm = (s: string) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
const tokens = (s: string) => new Set(norm(s).split(' ').filter(t => t.length > 1));
function nameScore(a: string, b: string): number {
  const na = norm(a), nb = norm(b);
  if (!na || !nb) return 0;
  if (na === nb) return 100;
  if (na.includes(nb) || nb.includes(na)) return 80;
  const ta = tokens(a), tb = tokens(b);
  let shared = 0;
  ta.forEach(t => { if (tb.has(t)) shared++; });
  return shared * 20;
}

// ── odds history (per device) ───────────────────────────────────────────────
const HIST_KEY = 'bv_odds_history_v1';
type Snap = [ts: number, ml1: number, ml2: number];
type HistStore = Record<string, { c: string; s: Snap[] }>;

function readHist(): HistStore {
  try { return JSON.parse(localStorage.getItem(HIST_KEY) ?? '{}') as HistStore; } catch { return {}; }
}
function writeHist(h: HistStore) {
  try { localStorage.setItem(HIST_KEY, JSON.stringify(h)); } catch { /* storage full/blocked — history is best-effort */ }
}

/** Record moneylines for a batch of games (called on every Live Odds refresh). */
export function recordOddsSnapshots(games: Array<{ id: string; commence_time: string; odds1: string; odds2: string }>) {
  const h = readHist();
  const now = Date.now();
  for (const g of games) {
    const a = parseAmerican(g.odds1), b = parseAmerican(g.odds2);
    if (a === null || b === null) continue;
    const entry = h[g.id] ?? { c: g.commence_time, s: [] };
    const last = entry.s[entry.s.length - 1];
    const changed = !last || last[1] !== a || last[2] !== b;
    if (changed || now - last[0] > 10 * 60 * 1000) entry.s.push([now, a, b]);
    if (entry.s.length > 80) entry.s.splice(1, entry.s.length - 80); // keep the first (opening) snapshot
    h[g.id] = entry;
  }
  // prune games that started more than a day ago
  for (const [id, e] of Object.entries(h)) {
    if (new Date(e.c).getTime() < now - 24 * 3600 * 1000) delete h[id];
  }
  writeHist(h);
}

export function getOddsHistory(gameId: string): { commence: string; snaps: Snap[] } | null {
  const e = readHist()[gameId];
  return e ? { commence: e.c, snaps: e.s } : null;
}

// ── fresh odds for one event ────────────────────────────────────────────────
export interface LivePrices { ml1: number; ml2: number; book: string; fetchedAt: Date }

export async function fetchEventMoneyline(sport: string, eventId: string, team1: string, team2: string): Promise<LivePrices | null> {
  const apiKey = import.meta.env.VITE_ODDS_API_KEY;
  const key = ODDS_SPORT_KEY[sport];
  if (!apiKey || !key || !eventId) return null;
  const url = `https://api.the-odds-api.com/v4/sports/${key}/events/${eventId}/odds?` +
    new URLSearchParams({ apiKey, regions: 'us', markets: 'h2h', oddsFormat: 'american' });
  const res = await fetch(url);
  if (!res.ok) return null;
  const ev = await res.json() as { bookmakers?: Array<{ key: string; title: string; markets?: Array<{ key: string; outcomes: Array<{ name: string; price: number }> }> }> };
  const books = [...(ev.bookmakers ?? [])].sort((a, b) => {
    const ia = PREFERRED_BOOKS.indexOf(a.key), ib = PREFERRED_BOOKS.indexOf(b.key);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  for (const bm of books) {
    const h2h = bm.markets?.find(m => m.key === 'h2h');
    const o1 = h2h?.outcomes.find(o => o.name === team1);
    const o2 = h2h?.outcomes.find(o => o.name === team2);
    if (o1 && o2) return { ml1: o1.price, ml2: o2.price, book: bm.title, fetchedAt: new Date() };
  }
  return null;
}

// ── ESPN game state ─────────────────────────────────────────────────────────
export interface EspnGameState {
  state: 'pre' | 'in' | 'post';
  detail: string;            // e.g. "10:00 - 1st Quarter", "Top 3rd"
  score1: number;            // team1 (away)
  score2: number;            // team2 (home)
  remaining: number | null;  // fraction of regulation left
  pregame: { prob1: number; source: string } | null; // team1 vig-free pregame win prob from ESPN odds
  total: number | null;
}

// Loose ESPN shapes — only what we read.
interface EspnCompetitor { homeAway: 'home' | 'away'; score?: string; team?: { displayName?: string; shortDisplayName?: string; abbreviation?: string; location?: string; name?: string } }
interface EspnOdds {
  details?: string; overUnder?: number; spread?: number;
  homeTeamOdds?: { moneyLine?: number; favorite?: boolean }; awayTeamOdds?: { moneyLine?: number; favorite?: boolean };
  moneyline?: { home?: { close?: { odds?: string }; open?: { odds?: string } }; away?: { close?: { odds?: string }; open?: { odds?: string } } };
}
interface EspnEvent {
  id?: string;
  competitions?: Array<{
    competitors?: EspnCompetitor[];
    status?: { clock?: number; displayClock?: string; period?: number; type?: { state?: string; detail?: string; shortDetail?: string } };
    situation?: { outs?: number };
    odds?: EspnOdds[];
  }>;
}

function parseMlbHalf(shortDetail: string, period: number): { period: number; half: 'top' | 'bottom'; outsOverride?: number } {
  const d = shortDetail.toLowerCase();
  if (d.startsWith('mid')) return { period, half: 'bottom', outsOverride: 0 };
  if (d.startsWith('end')) return { period: period + 1, half: 'top', outsOverride: 0 };
  if (d.startsWith('bot')) return { period, half: 'bottom' };
  return { period, half: 'top' };
}

function espnPregame(sport: string, odds: EspnOdds | undefined, team1IsHome: boolean, abbr1: string, abbr2: string): { prob1: number; source: string } | null {
  if (!odds) return null;
  // 1) moneylines (old and new ESPN shapes)
  const homeMl = parseAmerican(odds.homeTeamOdds?.moneyLine ?? odds.moneyline?.home?.close?.odds ?? odds.moneyline?.home?.open?.odds);
  const awayMl = parseAmerican(odds.awayTeamOdds?.moneyLine ?? odds.moneyline?.away?.close?.odds ?? odds.moneyline?.away?.open?.odds);
  if (homeMl !== null && awayMl !== null) {
    const pHome = devig(homeMl, awayMl);
    return { prob1: team1IsHome ? pHome : 1 - pHome, source: 'closing line (ESPN)' };
  }
  // 2) point spread, e.g. details "KC -3.5"
  const m = odds.details?.match(/^([A-Z0-9&]+)\s+(-?\d+(?:\.\d+)?)/i);
  if (m) {
    const favAbbr = m[1].toUpperCase();
    const pFav = probFromSpread(sport, parseFloat(m[2]));
    if (pFav !== null) {
      if (favAbbr === abbr1.toUpperCase()) return { prob1: pFav, source: 'closing spread (ESPN)' };
      if (favAbbr === abbr2.toUpperCase()) return { prob1: 1 - pFav, source: 'closing spread (ESPN)' };
    }
  }
  return null;
}

export async function fetchEspnGameState(sport: string, team1: string, team2: string, commenceIso: string): Promise<EspnGameState | null> {
  const path = ESPN_PATH[sport];
  if (!path) return null;
  const ymd = toLocalYmd(commenceIso).replace(/-/g, '');
  // College scoreboards only list ranked/featured games by default; ask for all of D-I.
  const extra = sport === 'NCAAFB' ? '&groups=80&limit=300' : sport === 'NCAAB' ? '&groups=50&limit=400' : '&limit=200';
  const res = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${path}/scoreboard?dates=${ymd}${extra}`);
  if (!res.ok) return null;
  const data = await res.json() as { events?: EspnEvent[] };

  let best: { ev: EspnEvent; c1: EspnCompetitor; c2: EspnCompetitor; score: number } | null = null;
  for (const ev of data.events ?? []) {
    const cs = ev.competitions?.[0]?.competitors ?? [];
    if (cs.length !== 2) continue;
    const nm = (c: EspnCompetitor) => c.team?.displayName ?? `${c.team?.location ?? ''} ${c.team?.name ?? ''}`;
    // Both teams must match on their own (>= 2 shared words) — one exact name
    // plus a stranger (Kansas State vs Kentucky) is a different game.
    const sA = [nameScore(team1, nm(cs[0])), nameScore(team2, nm(cs[1]))];
    const sB = [nameScore(team1, nm(cs[1])), nameScore(team2, nm(cs[0]))];
    const [pair, c1, c2] = Math.min(...sA) >= Math.min(...sB) ? [sA, cs[0], cs[1]] : [sB, cs[1], cs[0]];
    const s = pair[0] + pair[1];
    if (Math.min(...pair) >= 40 && (!best || s > best.score)) best = { ev, c1, c2, score: s };
  }
  if (!best) return null;

  const comp = best.ev.competitions![0];
  const st = comp.status ?? {};
  const state = (st.type?.state ?? 'pre') as EspnGameState['state'];
  const period = st.period ?? 1;
  let remaining: number | null;
  if (state === 'pre') remaining = 1;
  else if (state === 'post') remaining = 0;
  else if (sport === 'MLB') {
    const h = parseMlbHalf(st.type?.shortDetail ?? '', period);
    remaining = remainingFraction('MLB', { period: h.period, mlbHalf: h.half, mlbOuts: h.outsOverride ?? comp.situation?.outs ?? 0 });
  } else {
    remaining = remainingFraction(sport, { period, clockSeconds: st.clock ?? 0 });
  }

  const team1IsHome = best.c1.homeAway === 'home';
  const abbr1 = best.c1.team?.abbreviation ?? '', abbr2 = best.c2.team?.abbreviation ?? '';
  const odds = comp.odds?.[0];
  let pregame = espnPregame(sport, odds, team1IsHome, abbr1, abbr2);
  let total = typeof odds?.overUnder === 'number' ? odds.overUnder : null;

  // The scoreboard often drops odds once a game starts; the game summary's
  // "pickcenter" usually keeps the closing numbers.
  if ((!pregame || total === null) && best.ev.id && state !== 'pre') {
    try {
      const sres = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${path}/summary?event=${best.ev.id}`);
      if (sres.ok) {
        const summary = await sres.json() as { pickcenter?: EspnOdds[] };
        for (const pc of summary.pickcenter ?? []) {
          pregame = pregame ?? espnPregame(sport, pc, team1IsHome, abbr1, abbr2);
          if (total === null && typeof pc.overUnder === 'number') total = pc.overUnder;
          if (pregame && total !== null) break;
        }
      }
    } catch { /* summary is a best-effort fallback */ }
  }

  return {
    state,
    detail: st.type?.shortDetail ?? st.type?.detail ?? '',
    score1: parseInt(best.c1.score ?? '0', 10) || 0,
    score2: parseInt(best.c2.score ?? '0', 10) || 0,
    remaining,
    pregame,
    total,
  };
}

// ── shared pregame lines (saved server-side every 15 min by the snapshot job) ──
export interface SharedLine { awayMl: number; homeMl: number; total: number | null; book: string | null; capturedAt: string }

export async function fetchSharedLine(gameId: string): Promise<SharedLine | null> {
  try {
    const { data, error } = await supabase
      .from('game_lines')
      .select('away_ml, home_ml, total, book, updated_at')
      .eq('game_id', gameId)
      .maybeSingle();
    if (error || !data || data.away_ml == null || data.home_ml == null) return null;
    return { awayMl: data.away_ml, homeMl: data.home_ml, total: data.total ?? null, book: data.book ?? null, capturedAt: data.updated_at };
  } catch {
    return null;
  }
}

export interface PregameAnchor { prob1: number; source: string; ml1?: number; ml2?: number; total?: number | null }

/**
 * Best pregame anchor, in order:
 *   1. shared line saved before kickoff by the snapshot job (works for everyone)
 *   2. this device's last pre-kickoff line from Live Odds refreshes
 *   3. ESPN closing moneyline / spread (scoreboard, then game summary)
 */
export async function resolvePregameAnchor(gameId: string | undefined, espn: EspnGameState | null): Promise<PregameAnchor | null> {
  if (gameId) {
    const shared = await fetchSharedLine(gameId);
    if (shared) {
      const t = new Date(shared.capturedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      return { prob1: devig(shared.awayMl, shared.homeMl), source: `saved line before kickoff (${shared.book ?? 'consensus'}, ${t})`, ml1: shared.awayMl, ml2: shared.homeMl, total: shared.total };
    }
    const hist = getOddsHistory(gameId);
    if (hist) {
      const kickoff = new Date(hist.commence).getTime();
      const pre = hist.snaps.filter(s => s[0] < kickoff);
      const last = pre[pre.length - 1];
      if (last) return { prob1: devig(last[1], last[2]), source: 'last line before kickoff (this device)', ml1: last[1], ml2: last[2] };
    }
  }
  return espn?.pregame ?? null;
}
