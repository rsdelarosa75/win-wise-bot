// Parser for the v3/v4 pick format (NFL, NCAAFB, NBA, NCAAB, NHL):
//   🔥 **STRONG EDGE** | ✅ **EDGE DETECTED** | 🧭 **SLIGHT VALUE** | ⚪ **NO EDGE** | 🛑 **STAY AWAY**
//   **RAVENS ML +300** · Bovada                    (plays only)
//   Bobby 27% · Break-even 25% · Edge **+2.3%** ▰▱▱▱▱
//   📣 **BOBBY'S CALL:** Texans 27, Ravens 21
//   👀 **BOBBY'S LEAN:** TEXANS -6.5 (-110 · DraftKings) — reason (lean, not an edge)
//
// On a NO EDGE game, the headline can instead be the code-picked Best Bet:
//   🎯 **BOBBY'S BEST BET**
//   **WYOMING COWBOYS +1.5 (+100)** · BetMGM
//   Edge +0.9% · best price on the board, not a mispricing

export type Tier = "STRONG EDGE" | "EDGE DETECTED" | "SLIGHT VALUE" | "NO EDGE" | "STAY AWAY";
export const PLAY_TIERS: Tier[] = ["STRONG EDGE", "EDGE DETECTED", "SLIGHT VALUE"];

export interface ParsedPick {
  tier: Tier;
  isPlay: boolean;
  isBestBet: boolean;        // NO EDGE game, headline is the code-picked Best Bet
  bet: string | null;        // the play (or best bet), e.g. "RAVENS ML +300 · Bovada"
  statLine: string | null;   // "Bobby 27% · Break-even 25% · Edge +2.3% ▰▱▱▱▱" or the best-bet Edge line
  passLine: string | null;   // "Market has this priced right — pass"
  call: string | null;       // "Texans 27, Ravens 21"
  lean: string | null;       // "TEXANS -6.5 (-110 · DraftKings)"
  leanReason: string | null;
  consumed: Set<number>;     // line indexes the hero/cards already show
}

const plain = (l: string) => l.replace(/\*\*/g, "").trim();
const TIER_RE = /^(?:🔥|✅|🧭|⚪|🛑|❌)?️?\s*(STRONG EDGE|EDGE DETECTED|SLIGHT VALUE|NO EDGE|STAY AWAY)\s*$/iu;
const BEST_BET_RE = /^(?:🎯️?\s*)?BOBBY['’]?S BEST BET\s*$/iu;
const CALL_RE = /^(?:📣️?\s*)?BOBBY['’]?S CALL\s*:\s*(.+)$/iu;
const LEAN_RE = /^(?:👀️?\s*)?BOBBY['’]?S LEAN\s*:\s*(.+)$/iu;
const LABEL_RE = /^(?:\p{Extended_Pictographic}️?\s*)?[A-Z][A-Z' ’]+:/u; // "🧭 BOBBY'S TAKE:", "KEY FACTORS:"

export function parsePick(text: string): ParsedPick | null {
  const lines = text.split("\n");
  let tierIdx = lines.findIndex(l => TIER_RE.test(plain(l)));
  let isBestBet = false;
  if (tierIdx === -1) {
    tierIdx = lines.findIndex(l => BEST_BET_RE.test(plain(l)));
    if (tierIdx === -1) return null;
    isBestBet = true;
  }
  const tier: Tier = isBestBet ? "NO EDGE" : (plain(lines[tierIdx]).match(TIER_RE)![1].toUpperCase() as Tier);
  const isPlay = !isBestBet && PLAY_TIERS.includes(tier);
  const consumed = new Set<number>([tierIdx]);

  // Up to two lines after the headline: the bet + stat line, or the pass message.
  let bet: string | null = null, statLine: string | null = null, passLine: string | null = null;
  let i = tierIdx + 1;
  const next = () => { while (i < lines.length && !lines[i].trim()) i++; return i < lines.length ? i : -1; };
  if (isBestBet) {
    // Best Bet headline: next line is the bet, the one after is the Edge line.
    const j1 = next();
    if (j1 !== -1) { bet = plain(lines[j1]); consumed.add(j1); i = j1 + 1; }
    const j2 = next();
    if (j2 !== -1 && /^Edge\s/i.test(plain(lines[j2]))) { statLine = plain(lines[j2]); consumed.add(j2); i = j2 + 1; }
  } else {
    for (let k = 0; k < 2; k++) {
      const j = next();
      if (j === -1) break;
      const p = plain(lines[j]);
      if (LABEL_RE.test(p) || CALL_RE.test(p) || LEAN_RE.test(p)) break;
      if (/^Bobby \d/i.test(p)) statLine = p;
      else if (isPlay && !bet) bet = p;
      else if (!isPlay && !passLine) passLine = p;
      else break;
      consumed.add(j); i = j + 1;
    }
  }

  let call: string | null = null, lean: string | null = null, leanReason: string | null = null;
  lines.forEach((l, idx) => {
    const p = plain(l);
    const c = p.match(CALL_RE);
    // "none"/"n/a" placeholders (e.g. started games) are consumed but never shown.
    const empty = (v: string) => /^(none|n\/a|na|-|—)\b/i.test(v.trim());
    if (c && !call) { consumed.add(idx); if (!empty(c[1])) call = c[1].trim(); return; }
    const m = p.match(LEAN_RE);
    if (m && !lean) {
      consumed.add(idx);
      if (/^(none|n\/a|na|-|—)\b/i.test(m[1].trim())) return;
      const body = m[1].replace(/\s*\(lean, not an edge\)\s*$/i, "").trim();
      const [opt, ...why] = body.split(/\s+[—–-]\s+/);
      lean = opt.trim();
      leanReason = why.join(" — ").trim() || null;
      consumed.add(idx);
    }
  });
  if (isPlay) { lean = null; leanReason = null; } // the play is the pick

  return { tier, isPlay, isBestBet, bet, statLine, passLine, call, lean, leanReason, consumed };
}

export const tierConfidence = (t: Tier): "High" | "Medium" | "Low" =>
  t === "STRONG EDGE" ? "High" : t === "EDGE DETECTED" ? "Medium" : "Low";
