// ============================================================================
// Live Edge engine — in-game moneyline value.
//
// Question it answers: after the score moves (e.g. the dog scores first), did
// the live market move the favorite's price further than the game state
// justifies? All math lives here so the numbers are deterministic; nothing is
// left to an LLM.
//
// Models
//   NFL / NCAAFB / NBA / NCAAB / WNBA — normal final-margin model (Stern): expected
//     margin scales with time left, SD scales with sqrt(time left).
//   NHL / MLB                  — Poisson scoring for the time left; ties go to
//     the side more likely to score next (sudden-death OT / extras).
// ============================================================================

export type LiveSport = 'NFL' | 'NCAAFB' | 'NBA' | 'NCAAB' | 'WNBA' | 'NHL' | 'MLB';

export const LIVE_SUPPORTED: readonly string[] = ['NFL', 'NCAAFB', 'NBA', 'NCAAB', 'WNBA', 'NHL', 'MLB'];

export const LIVE_CONFIG = {
  MIN_EDGE: 3.0,       // win-prob points needed to call a play
  HIGH_EDGE: 6.0,      // points needed for HIGH confidence
  MIN_REMAINING: 0.35, // thesis is "early" — after ~65% of the game, no plays
};

// Full-game final-margin standard deviation, in points.
const SIGMA: Record<string, number> = { NFL: 13.45, NCAAFB: 16.0, NBA: 12.0, NCAAB: 11.0, WNBA: 11.0 };
// Fallback pregame totals when no total is available.
const DEFAULT_TOTAL: Record<string, number> = { NHL: 6.0, MLB: 8.5 };

// ── odds helpers ─────────────────────────────────────────────────────────────
export const parseAmerican = (s: string | number | undefined | null): number | null => {
  if (s === undefined || s === null) return null;
  const n = typeof s === 'number' ? s : parseFloat(String(s).replace(/[^\d.+-]/g, ''));
  if (!isFinite(n) || n === 0 || Math.abs(n) < 100) return null;
  return n;
};
export const impliedProb = (american: number): number =>
  american < 0 ? -american / (-american + 100) : 100 / (american + 100);
export const toAmerican = (p: number): number => {
  const q = Math.min(0.995, Math.max(0.005, p));
  return q >= 0.5 ? Math.round((-100 * q) / (1 - q)) : Math.round((100 * (1 - q)) / q);
};
export const fmtAmerican = (a: number): string => (a > 0 ? `+${a}` : `${a}`);
/** Vig-free probability of side A from a two-way moneyline. */
export const devig = (a: number, b: number): number => {
  const ia = impliedProb(a), ib = impliedProb(b);
  return ia / (ia + ib);
};
const r1 = (x: number) => Math.round(x * 10) / 10;

// ── distributions ────────────────────────────────────────────────────────────
export function normCdf(x: number): number {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return x >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}
export function normInv(p: number): number {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  if (p < pl) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - pl) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  const q = p - 0.5, r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}
function pois(k: number, l: number): number {
  let p = Math.exp(-l);
  for (let i = 1; i <= k; i++) p *= l / i;
  return p;
}
/** P(favorite wins) given current lead and expected remaining scoring for each side. */
export function poissonWin(lead: number, lf: number, ld: number): number {
  if (lf + ld <= 0) return lead > 0 ? 1 : lead < 0 ? 0 : 0.5;
  const share = lf / (lf + ld);
  let win = 0, tie = 0;
  for (let a = 0; a <= 25; a++) {
    const pa = pois(a, lf);
    for (let b = 0; b <= 25; b++) {
      const diff = lead + a - b, pp = pa * pois(b, ld);
      if (diff > 0) win += pp; else if (diff === 0) tie += pp;
    }
  }
  return win + tie * share;
}

/** Pregame win probability implied by a point spread (favorite laying `spread` points). */
export function probFromSpread(sport: string, spreadAbs: number): number | null {
  const sigma = SIGMA[sport];
  if (!sigma) return null;
  return normCdf(Math.abs(spreadAbs) / sigma);
}

// ── main ─────────────────────────────────────────────────────────────────────
export interface LiveEdgeInput {
  sport: string;
  favorite: string;
  underdog: string;
  pregameFavProb: number;  // vig-free, 0–1, must be >= 0.5
  liveFavMl: number;
  liveDogMl: number;
  favScore: number;
  dogScore: number;
  remaining: number;       // fraction of regulation left, 0–1
  pregameTotal?: number | null;
}

export type LiveVerdict = 'VALUE_FAV' | 'VALUE_DOG' | 'NO_EDGE' | 'NOT_THE_SPOT' | 'TOO_LATE';

export interface LiveEdgeResult {
  verdict: LiveVerdict;
  confidence: 'HIGH' | 'MEDIUM' | null;
  remainingPct: number;
  pregameFavPct: number;
  marketFavPct: number;     // live, vig-free
  modelFavPct: number;
  marketMovePts: number;    // how far the market dropped the fav
  modelMovePts: number;     // how far it should have
  overreactionPts: number;  // + = market over-punished the fav
  favBreakevenPct: number;
  favEdgePts: number;
  dogBreakevenPct: number;
  dogEdgePts: number;
  bestSide: string;
  bestPrice: string;
  bestEdgePts: number;
  playAtOrBetter: string;   // minimum price for the best side to still clear MIN_EDGE
  favBuyPrice: string;
  dogBuyPrice: string;
  modelNote: string;
}

export function computeLiveEdge(i: LiveEdgeInput): LiveEdgeResult {
  const { MIN_EDGE, HIGH_EDGE, MIN_REMAINING } = LIVE_CONFIG;
  const r = Math.max(0, Math.min(1, i.remaining));
  const preFav = Math.min(0.995, Math.max(0.5, i.pregameFavProb));
  const lead = i.favScore - i.dogScore;

  let modelFav: number;
  let modelNote: string;
  const sigma = SIGMA[i.sport];
  if (sigma) {
    const mu = sigma * normInv(preFav); // pregame expected margin consistent with the ML
    modelFav = r <= 0 ? (lead > 0 ? 1 : lead < 0 ? 0 : 0.5) : normCdf((lead + mu * r) / (sigma * Math.sqrt(r)));
    modelNote = `Margin model · fav expected by ${r1(mu)} pts pregame`;
  } else {
    const total = i.pregameTotal && i.pregameTotal > 0 ? i.pregameTotal : DEFAULT_TOTAL[i.sport] ?? 6;
    let lo = 0.5, hi = 0.95;
    for (let k = 0; k < 40; k++) {
      const m = (lo + hi) / 2;
      if (poissonWin(0, total * m, total * (1 - m)) < preFav) lo = m; else hi = m;
    }
    const s = (lo + hi) / 2;
    modelFav = poissonWin(lead, total * s * r, total * (1 - s) * r);
    modelNote = `Scoring model · fav ${r1(s * 100)}% of ${total} expected ${i.sport === 'MLB' ? 'runs' : 'goals'}`;
  }

  const favBE = impliedProb(i.liveFavMl);
  const dogBE = impliedProb(i.liveDogMl);
  const liveFair = devig(i.liveFavMl, i.liveDogMl);
  const favEdge = (modelFav - favBE) * 100;
  const dogEdge = (1 - modelFav - dogBE) * 100;
  const marketMove = (preFav - liveFair) * 100;
  const modelMove = (preFav - modelFav) * 100;

  const favBest = favEdge >= dogEdge;
  const best = favBest
    ? { side: i.favorite, edge: favEdge, p: modelFav, ml: i.liveFavMl }
    : { side: i.underdog, edge: dogEdge, p: 1 - modelFav, ml: i.liveDogMl };

  let verdict: LiveVerdict;
  let confidence: LiveEdgeResult['confidence'] = null;
  if (r < MIN_REMAINING) verdict = 'TOO_LATE';
  else if (best.edge >= MIN_EDGE) {
    // Backing a favorite that is already ahead isn't the comeback thesis.
    if (favBest && lead >= 0) verdict = 'NOT_THE_SPOT';
    else {
      verdict = favBest ? 'VALUE_FAV' : 'VALUE_DOG';
      confidence = best.edge >= HIGH_EDGE && r >= 0.5 ? 'HIGH' : 'MEDIUM';
    }
  } else verdict = 'NO_EDGE';

  return {
    verdict, confidence,
    remainingPct: r1(r * 100),
    pregameFavPct: r1(preFav * 100),
    marketFavPct: r1(liveFair * 100),
    modelFavPct: r1(modelFav * 100),
    marketMovePts: r1(marketMove),
    modelMovePts: r1(modelMove),
    overreactionPts: r1(marketMove - modelMove),
    favBreakevenPct: r1(favBE * 100),
    favEdgePts: r1(favEdge),
    dogBreakevenPct: r1(dogBE * 100),
    dogEdgePts: r1(dogEdge),
    bestSide: best.side,
    bestPrice: fmtAmerican(best.ml),
    bestEdgePts: r1(best.edge),
    playAtOrBetter: fmtAmerican(toAmerican(best.p - MIN_EDGE / 100)),
    favBuyPrice: fmtAmerican(toAmerican(modelFav - MIN_EDGE / 100)),
    dogBuyPrice: fmtAmerican(toAmerican(1 - modelFav - MIN_EDGE / 100)),
    modelNote,
  };
}

// ── game clock → fraction of regulation remaining ───────────────────────────
const CLOCK_FORMAT: Record<string, [periods: number, secondsPerPeriod: number]> = {
  NFL: [4, 900], NCAAFB: [4, 900], NBA: [4, 720], NCAAB: [2, 1200], WNBA: [4, 600], NHL: [3, 1200],
};

export function remainingFraction(
  sport: string,
  g: { period: number; clockSeconds?: number; mlbHalf?: 'top' | 'bottom'; mlbOuts?: number },
): number | null {
  const fmt = CLOCK_FORMAT[sport];
  if (fmt) {
    const [periods, len] = fmt;
    if (g.period > periods) return 0; // overtime
    const left = Math.max(0, periods - g.period) * len + Math.max(0, Math.min(len, g.clockSeconds ?? 0));
    return Math.max(0, Math.min(1, left / (periods * len)));
  }
  if (sport === 'MLB') {
    const outsDone = (g.period - 1) * 6 + (g.mlbHalf === 'bottom' ? 3 : 0) + (g.mlbOuts ?? 0);
    return Math.max(0, Math.min(1, (54 - outsDone) / 54));
  }
  return null;
}
