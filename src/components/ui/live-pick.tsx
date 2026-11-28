import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, AlertCircle, Bookmark, Check } from 'lucide-react';
import { toast as sonnerToast } from 'sonner';
import { Card } from '@/components/ui/card';
import type { GameOdds } from '@/components/ui/live-odds';
import { usePicks } from '@/hooks/use-picks';
import {
  computeLiveEdge, devig, fmtAmerican, parseAmerican, LIVE_CONFIG,
  type LiveEdgeResult,
} from '@/lib/live-edge';
import {
  fetchEspnGameState, fetchEventMoneyline, getOddsHistory, resolvePregameAnchor,
  type EspnGameState, type LivePrices, type PregameAnchor,
} from '@/lib/live-game';

const AUTO_REFRESH_MS = 2 * 60 * 1000;
const GOLD = '#F5A100';

interface LivePickProps {
  sport: string;
  odds: GameOdds; // team1 = away, team2 = home
}

type Status =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'final'; espn: EspnGameState }
  | { kind: 'ready'; espn: EspnGameState | null; prices: LivePrices; anchor: PregameAnchor | null; edge: LiveEdgeResult | null; fav: string; dog: string; reason?: string };

export const LivePick = ({ sport, odds }: LivePickProps) => {
  const { team1, team2, gameId, commenceTime } = odds;
  const [status, setStatus] = useState<Status>({ kind: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const [saved, setSaved] = useState(false);
  const { savePick } = usePicks();

  const run = useCallback(async () => {
    setRefreshing(true);
    try {
      const [espn, fresh] = await Promise.all([
        fetchEspnGameState(sport, team1, team2, commenceTime ?? new Date().toISOString()).catch(() => null),
        gameId ? fetchEventMoneyline(sport, gameId, team1, team2).catch(() => null) : Promise.resolve(null),
      ]);

      if (espn?.state === 'post') { setStatus({ kind: 'final', espn }); return; }

      // Fresh price for this event, else the price from the Live Odds list.
      const fallback1 = parseAmerican(odds.ml1), fallback2 = parseAmerican(odds.ml2);
      const prices: LivePrices | null = fresh ?? (fallback1 !== null && fallback2 !== null
        ? { ml1: fallback1, ml2: fallback2, book: 'Live Odds list', fetchedAt: new Date() } : null);
      if (!prices) {
        setStatus({ kind: 'error', message: 'Books have the moneyline off the board right now. That usually happens during a big swing or review. Try again in a minute.' });
        return;
      }

      const anchor = await resolvePregameAnchor(gameId, espn);
      const team1Fav = anchor ? anchor.prob1 >= 0.5 : devig(prices.ml1, prices.ml2) >= 0.5;
      const fav = team1Fav ? team1 : team2;
      const dog = team1Fav ? team2 : team1;

      let edge: LiveEdgeResult | null = null;
      let reason: string | undefined;
      if (!anchor) reason = "No pregame line on file for this game yet, so Bobby can't tell whether the market overreacted. Games starting from now on are saved automatically before kickoff.";
      else if (!espn || espn.remaining === null) reason = "Couldn't get the score and clock for this game, so there's no live read.";
      else {
        edge = computeLiveEdge({
          sport,
          favorite: fav,
          underdog: dog,
          pregameFavProb: team1Fav ? anchor.prob1 : 1 - anchor.prob1,
          liveFavMl: team1Fav ? prices.ml1 : prices.ml2,
          liveDogMl: team1Fav ? prices.ml2 : prices.ml1,
          favScore: team1Fav ? espn.score1 : espn.score2,
          dogScore: team1Fav ? espn.score2 : espn.score1,
          remaining: espn.remaining,
          pregameTotal: anchor.total ?? espn.total,
        });
      }
      setStatus({ kind: 'ready', espn, prices, anchor, edge, fav, dog, reason });
    } catch (e) {
      setStatus({ kind: 'error', message: e instanceof Error ? e.message : 'Something went wrong loading the live game.' });
    } finally {
      setRefreshing(false);
    }
  }, [sport, team1, team2, gameId, commenceTime, odds.ml1, odds.ml2]);

  useEffect(() => {
    run();
    const id = setInterval(run, AUTO_REFRESH_MS);
    return () => clearInterval(id);
  }, [run]);

  useEffect(() => { setSaved(false); }, [status]);


  if (status.kind === 'loading') {
    return (
      <Card className="p-8 border-primary/20">
        <div className="flex flex-col items-center gap-3 py-4">
          <RefreshCw className="w-6 h-6 animate-spin text-primary" />
          <p className="text-sm text-muted-foreground">Bobby's reading the live line…</p>
        </div>
      </Card>
    );
  }

  if (status.kind === 'error') {
    return (
      <Card className="p-5 border-primary/20 space-y-3">
        <div className="flex items-start gap-2 text-sm"><AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-muted-foreground" />{status.message}</div>
        <RefreshButton onClick={run} spinning={refreshing} />
      </Card>
    );
  }

  if (status.kind === 'final') {
    const e = status.espn;
    return (
      <Card className="p-5 border-primary/20 space-y-2">
        <p className="text-xs font-bold tracking-widest text-muted-foreground">FINAL</p>
        <ScoreLine t1={team1} t2={team2} s1={e.score1} s2={e.score2} />
        <p className="text-sm text-muted-foreground">This one's over, so there's no live play.</p>
      </Card>
    );
  }

  const { espn, prices, anchor, edge, fav, dog, reason } = status;
  // Read fresh each render — every refresh re-renders, and history is a cheap localStorage read.
  const history = gameId ? getOddsHistory(gameId) : null;
  const isPlay = edge && (edge.verdict === 'VALUE_FAV' || edge.verdict === 'VALUE_DOG');

  const handleSave = async () => {
    if (!edge || !isPlay) return;
    try {
      await savePick({
        teams: `${team1} vs ${team2}`,
        sport,
        pick: `${edge.bestSide} ML ${edge.bestPrice} (live)`,
        confidence: edge.confidence === 'HIGH' ? 'High' : 'Medium',
        analysis: `LIVE · ${espn?.detail ?? ''} · ${team1} ${espn?.score1 ?? ''}–${espn?.score2 ?? ''} ${team2}. Market ${fav} ${edge.marketFavPct}% vs Bobby ${edge.modelFavPct}%. Edge ${edge.bestEdgePts} pts. Play at ${edge.playAtOrBetter} or better.`,
        odds: `${fmtAmerican(prices.ml1)} / ${fmtAmerican(prices.ml2)}`,
        bet_type: 'Live Moneyline',
      });
      setSaved(true);
      sonnerToast('Saved to Tracker! 🎲✅');
    } catch {
      sonnerToast('Failed to save pick. Try again.');
    }
  };

  return (
    <div className="space-y-3">
      <Card className="p-4 border-primary/20 space-y-4 overflow-hidden">
        {/* Live header */}
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-[11px] font-black tracking-widest text-loss">
            <span className="relative flex w-2 h-2">
              <span className="absolute inline-flex w-full h-full rounded-full bg-loss opacity-60 animate-ping" />
              <span className="relative inline-flex w-2 h-2 rounded-full bg-loss" />
            </span>
            LIVE{espn?.detail ? ` · ${espn.detail}` : ''}
          </span>
          <RefreshButton onClick={run} spinning={refreshing} />
        </div>
        {espn && <ScoreLine t1={team1} t2={team2} s1={espn.score1} s2={espn.score2} />}

        {/* Hero */}
        <div className="rounded-xl p-4 space-y-2" style={{ border: `2px solid ${GOLD}`, background: 'rgba(245,161,0,0.08)' }}>
          <Hero edge={edge} fav={fav} dog={dog} reason={reason} />
        </div>

        {edge && (
          <>
            <div className="grid grid-cols-3 gap-2 text-center">
              <Stat label="Pregame" value={`${edge.pregameFavPct}%`} />
              <Stat label="Market now" value={`${edge.marketFavPct}%`} />
              <Stat label="Bobby" value={`${edge.modelFavPct}%`} accent />
            </div>
            <p className="text-xs text-muted-foreground -mt-1 text-center">{fav}'s chance to win</p>
            <MoveRead edge={edge} fav={fav} />
            <div className="rounded-lg bg-secondary/50 px-3 py-2 text-xs">
              <span className="font-semibold">🔁 Watch for: </span>
              {fav} at <b>{edge.favBuyPrice}</b> or better · {dog} at <b>{edge.dogBuyPrice}</b> or better
            </div>
          </>
        )}

        <LineMovement history={history} fav={fav} favIsTeam1={fav === team1} current={prices} commence={commenceTime} />

        <div className="text-[10px] text-muted-foreground space-y-0.5">
          <p>
            Live: {team1} {fmtAmerican(prices.ml1)} / {team2} {fmtAmerican(prices.ml2)} · {prices.book} ·{' '}
            {prices.fetchedAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
          </p>
          {anchor && <p>Pregame anchor: {anchor.source}{anchor.ml1 ? ` (${fmtAmerican(anchor.ml1)} / ${fmtAmerican(anchor.ml2!)})` : ''}</p>}
          {edge && <p>{edge.modelNote} · auto-refreshes every 2 min</p>}
        </div>
      </Card>

      {isPlay && (
        <button
          onClick={handleSave}
          disabled={saved}
          className="w-full min-h-[48px] rounded-md text-sm font-black text-black uppercase tracking-wide flex items-center justify-center gap-2 disabled:opacity-70"
          style={{ backgroundColor: GOLD }}
        >
          {saved ? <><Check className="w-4 h-4" /> Saved</> : <><Bookmark className="w-4 h-4" /> Save Live Pick</>}
        </button>
      )}

      <p className="text-[10px] text-muted-foreground leading-relaxed px-1">
        ⚠️ Live lines move in seconds and books may delay or reject live bets. Confirm the price before you tap.
        Bobby's read assumes both teams are as strong as they were before kickoff. If a starter just got hurt, pass.
        For entertainment only. Bet responsibly.
      </p>
    </div>
  );
};

// ── pieces ───────────────────────────────────────────────────────────────────
const RefreshButton = ({ onClick, spinning }: { onClick: () => void; spinning: boolean }) => (
  <button onClick={onClick} disabled={spinning} className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50">
    <RefreshCw className={`w-3.5 h-3.5 ${spinning ? 'animate-spin' : ''}`} /> Refresh
  </button>
);

const ScoreLine = ({ t1, t2, s1, s2 }: { t1: string; t2: string; s1: number; s2: number }) => (
  <div className="space-y-1">
    {[[t1, s1, s1 > s2], [t2, s2, s2 > s1]].map(([t, s, lead]) => (
      <div key={String(t)} className="flex items-center justify-between gap-2">
        <span className={`text-sm min-w-0 truncate ${lead ? 'font-bold' : 'text-muted-foreground'}`}>{t as string}</span>
        <span className={`text-lg tabular-nums ${lead ? 'font-black' : 'font-semibold text-muted-foreground'}`}>{s as number}</span>
      </div>
    ))}
  </div>
);

const Stat = ({ label, value, accent }: { label: string; value: string; accent?: boolean }) => (
  <div className="rounded-lg bg-secondary/50 py-2">
    <div className="text-[10px] text-muted-foreground">{label}</div>
    <div className="text-base font-black tabular-nums" style={accent ? { color: 'hsl(var(--bv-accent-text))' } : undefined}>{value}</div>
  </div>
);

function Hero({ edge, fav, dog, reason }: { edge: LiveEdgeResult | null; fav: string; dog: string; reason?: string }) {
  const label = (t: string) => <p className="text-[11px] font-black tracking-widest" style={{ color: 'hsl(var(--bv-accent-text))' }}>{t}</p>;
  if (!edge) return <>{label('NO LIVE READ')}<p className="text-sm">{reason}</p></>;
  switch (edge.verdict) {
    case 'VALUE_FAV':
    case 'VALUE_DOG':
      return (
        <>
          <div className="flex items-center justify-between gap-2">
            {label(edge.verdict === 'VALUE_FAV' ? '🔥 LIVE EDGE · COMEBACK VALUE' : '🔥 LIVE EDGE · RIDE THE DOG')}
            {edge.confidence && <span className="text-[10px] font-black px-2 py-0.5 rounded text-black" style={{ backgroundColor: GOLD }}>{edge.confidence}</span>}
          </div>
          <p className="text-2xl font-black leading-tight" style={{ color: 'hsl(var(--bv-accent-text))' }}>{edge.bestSide.toUpperCase()} ML {edge.bestPrice}</p>
          <p className="text-sm"><b>+{edge.bestEdgePts} pts</b> edge · play only at <b>{edge.playAtOrBetter}</b> or better</p>
        </>
      );
    case 'NO_EDGE':
      return <>{label('🧊 NO EDGE RIGHT NOW')}<p className="text-sm">The market has this priced about right. Hang on and wait for a better number.</p></>;
    case 'NOT_THE_SPOT':
      return <>{label('⏸️ NOT THE SPOT')}<p className="text-sm">{fav} is already ahead. The comeback play only works when the favorite is trailing.</p></>;
    case 'TOO_LATE':
      return <>{label('⌛ TOO LATE FOR A LIVE PLAY')}<p className="text-sm">With {edge.remainingPct}% of the game left, one score swings too much for this model. {dog} vs {fav} is a pass.</p></>;
  }
}

function MoveRead({ edge, fav }: { edge: LiveEdgeResult; fav: string }) {
  const o = edge.overreactionPts;
  const verdict = Math.abs(o) < LIVE_CONFIG.MIN_EDGE
    ? 'about right'
    : o > 0 ? `${o} pts too far (overreaction)` : `${Math.abs(o)} pts too little (underreaction)`;
  return (
    <p className="text-sm leading-relaxed">
      📊 The market dropped <b>{fav}</b> by <b>{edge.marketMovePts} pts</b>. The game state justifies{' '}
      <b>{edge.modelMovePts} pts</b>, so the market moved <b>{verdict}</b>.
    </p>
  );
}

function LineMovement({ history, fav, favIsTeam1, current, commence }: {
  history: ReturnType<typeof getOddsHistory>; fav: string; favIsTeam1: boolean; current: LivePrices; commence?: string;
}) {
  // Chart the favorite (matches the stats above), from 1h before kickoff onward.
  const kick = commence ? new Date(commence).getTime() : null;
  const favP = (a: number, b: number) => (favIsTeam1 ? devig(a, b) : 1 - devig(a, b));
  const all = (history?.snaps ?? []).map(s => ({ t: s[0], p: favP(s[1], s[2]) }));
  const windowStart = kick ? kick - 3600 * 1000 : -Infinity;
  const lastBefore = [...all].reverse().find(q => q.t < windowStart);
  const pts = all.filter(q => q.t >= windowStart);
  if (lastBefore) pts.unshift({ t: windowStart, p: lastBefore.p });
  pts.push({ t: current.fetchedAt.getTime(), p: favP(current.ml1, current.ml2) });
  if (pts.length < 2) {
    return <p className="text-[11px] text-muted-foreground">📈 Line movement fills in as the app refreshes odds for this game.</p>;
  }
  const W = 300, H = 64, pad = 4;
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t || t0 + 1;
  const x = (t: number) => pad + ((t - t0) / Math.max(1, t1 - t0)) * (W - 2 * pad);
  const y = (p: number) => pad + (1 - p) * (H - 2 * pad);
  const path = pts.map((q, i) => `${i ? 'L' : 'M'}${x(q.t).toFixed(1)},${y(q.p).toFixed(1)}`).join(' ');
  const first = pts[0].p, last = pts[pts.length - 1].p;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px]">
        <span className="font-semibold">📈 {fav} win chance (market)</span>
        <span className="tabular-nums text-muted-foreground">{Math.round(first * 100)}% → <b className="text-foreground">{Math.round(last * 100)}%</b></span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-16" role="img" aria-label={`${fav} market win probability over time`}>
        <line x1={pad} x2={W - pad} y1={y(0.5)} y2={y(0.5)} stroke="currentColor" strokeOpacity="0.15" strokeDasharray="3 3" />
        {kick && kick > t0 && kick < t1 && (
          <line x1={x(kick)} x2={x(kick)} y1={pad} y2={H - pad} stroke="currentColor" strokeOpacity="0.3" />
        )}
        <path d={path} fill="none" stroke={GOLD} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={x(pts[pts.length - 1].t)} cy={y(last)} r="3" fill={GOLD} />
      </svg>
      <p className="text-[10px] text-muted-foreground">Starts an hour before kickoff (vertical line). Each point is a line the app saw on refresh.</p>
    </div>
  );
}
