import { useMemo, useState } from "react";
import { Bell, Star, ChevronDown, ChevronUp } from "lucide-react";
import { toast as sonnerToast } from "sonner";
import { Card } from "@/components/ui/card";
import type { GameOdds } from "@/components/ui/live-odds";
import { useBoard, isBoardPlay, type BoardGame } from "@/hooks/use-board";
import { toLocalYmd } from "@/lib/dates";

type Sport = "Soccer" | "NHL" | "WNBA" | "MLB" | "NFL" | "NCAAFB" | "NBA" | "NCAAB";
const GOLD = "#F5A100";
const EMOJI: Record<string, string> = { NFL: "🏈", NCAAFB: "🏈", NBA: "🏀", NCAAB: "🏀", WNBA: "🏀", NHL: "🏒", MLB: "⚾" };

const nick = (t: string) => t.trim().split(" ").pop() ?? t;
const am = (n: number | null) => (n == null ? "n/a" : n > 0 ? `+${n}` : `${n}`);
const TIER_COLOR: Record<string, string> = { "STRONG EDGE": "#F5A100", "EDGE DETECTED": "#22c55e", "SLIGHT VALUE": "#2DD4BF" };
const implied = (o: number) => (o > 0 ? 100 / (o + 100) : Math.abs(o) / (Math.abs(o) + 100));
/** Which side/price/book best_edge refers to — a play already knows it; otherwise
 *  re-derive with the same home-vs-away tie-break board-pricing.mjs uses. */
const bestPriceFor = (g: BoardGame): { side: string; price: number | null; book: string | null } | null => {
  if (g.play_side != null) return { side: g.play_side, price: g.play_price, book: g.play_book };
  if (g.fair_home == null || g.best_home_ml == null || g.best_away_ml == null) return null;
  const fairAway = g.fair_away ?? 100 - g.fair_home;
  const edgeHome = g.fair_home / 100 - implied(g.best_home_ml);
  const edgeAway = fairAway / 100 - implied(g.best_away_ml);
  return edgeHome >= edgeAway
    ? { side: g.home_team, price: g.best_home_ml, book: g.best_home_ml_book }
    : { side: g.away_team, price: g.best_away_ml, book: g.best_away_ml_book };
};
const kickoff = (iso: string) => {
  const d = new Date(iso);
  const today = toLocalYmd(new Date().toISOString()) === toLocalYmd(iso);
  return (today ? "" : d.toLocaleDateString([], { weekday: "short" }) + " ") + d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
};
const ago = (iso?: string) => {
  if (!iso) return "";
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.round(m / 60)}h ago`;
};
/** Bobby's Call, winner first: "Texans 27–21". */
const callText = (g: Pick<BoardGame, "home_team" | "away_team" | "proj_home" | "proj_away">) => {
  if (g.proj_home == null || g.proj_away == null) return null;
  const homeWins = g.proj_home > g.proj_away;
  return `${nick(homeWins ? g.home_team : g.away_team)} ${Math.max(g.proj_home, g.proj_away)}–${Math.min(g.proj_home, g.proj_away)}`;
};

interface Props {
  onGameSelect: (teams: string, date: string, odds?: GameOdds, sport?: Sport) => void;
}

export const BobbysBoard = ({ onGameSelect }: Props) => {
  const { games, watched, alerts, unseen, available, loading, toggleWatch, markAlertsSeen, signedIn } = useBoard();
  const [showAll, setShowAll] = useState(false);
  const [showAlerts, setShowAlerts] = useState(false);

  const plays = useMemo(() => games.filter(isBoardPlay), [games]);
  // Tonight's top 3: every game kicking off today, ranked by best_edge (least
  // negative first) regardless of tier — a plain ranking of "closest to value,"
  // not just the plays.
  const topTonight = useMemo(() => {
    const today = toLocalYmd(new Date().toISOString());
    return games
      // Same price window as the engine's Best Bet: no -250-or-shorter favorites (they always
      // look closest to break-even under Shin devig) and no +400-or-longer longshots.
      .filter(g => {
        if (toLocalYmd(g.commence_time) !== today || g.best_edge == null) return false;
        const p = bestPriceFor(g)?.price;
        return p != null && p >= -250 && p < 400;
      })
      .sort((a, b) => (b.best_edge as number) - (a.best_edge as number))
      .slice(0, 3);
  }, [games]);
  // On watch: games you starred, plus the 3 closest to becoming a play.
  const watch = useMemo(() => {
    const starred = games.filter(g => !isBoardPlay(g) && watched.has(g.game_id));
    const close = games
      .filter(g => !isBoardPlay(g) && g.watch && !watched.has(g.game_id))
      .sort((a, b) => (b.best_edge ?? -99) - (a.best_edge ?? -99))
      .slice(0, 3);
    return [...starred, ...close];
  }, [games, watched]);
  const rest = useMemo(() => {
    const shown = new Set(watch.map(g => g.game_id));
    return games.filter(g => !isBoardPlay(g) && !shown.has(g.game_id));
  }, [games, watch]);

  if (!available || (loading && !games.length) || !games.length) return null; // hidden until the board job runs

  const open = (g: BoardGame) => {
    const odds: GameOdds = {
      team1: g.away_team, team2: g.home_team,
      ml1: am(g.best_away_ml), ml2: am(g.best_home_ml),
      gameId: g.game_id, commenceTime: g.commence_time,
    };
    onGameSelect(`${g.away_team} vs ${g.home_team}`, toLocalYmd(g.commence_time), odds, g.sport as Sport);
  };

  const star = async (g: BoardGame) => {
    if (!signedIn) { sonnerToast("Sign in to watch games"); return; }
    const adding = !watched.has(g.game_id);
    const ok = await toggleWatch(g.game_id);
    if (ok) sonnerToast(adding ? `Watching ${nick(g.away_team)} @ ${nick(g.home_team)}. Alerts show here when a book hits Bobby's number.` : "Removed from watch list");
  };

  const Row = ({ g }: { g: BoardGame }) => {
    const play = isBoardPlay(g);
    const call = callText(g);
    const w = watched.has(g.game_id);
    return (
      <div className="flex items-stretch gap-2 rounded-lg border px-3 py-2.5"
        style={play ? { borderColor: GOLD, background: "rgba(245,161,0,0.07)" } : undefined}>
        <button onClick={() => open(g)} className="flex-1 min-w-0 text-left">
          <div className="flex items-center gap-1.5 text-sm font-semibold min-w-0">
            <span className="shrink-0">{EMOJI[g.sport] ?? "🎲"}</span>
            <span className="truncate">{nick(g.away_team)} @ {nick(g.home_team)}</span>
            <span className="shrink-0 text-[11px] font-normal text-muted-foreground">· {kickoff(g.commence_time)}</span>
          </div>
          {play ? (
            <div className="text-xs mt-0.5 font-bold" style={{ color: "hsl(var(--bv-accent-text))" }}>
              {nick(g.play_side ?? "")} ML {am(g.play_price)} · {g.play_book} · +{g.play_edge}%
            </div>
          ) : (
            <>
              <div className="text-xs mt-0.5 text-muted-foreground truncate">{call ? <>📣 {call}</> : "No call yet"}</div>
              {(g.watch || w) && g.trigger_away_ml != null && g.trigger_home_ml != null && (
                <div className="text-[11px] mt-0.5" style={{ color: "hsl(var(--bv-accent-text))" }}>
                  Play at {nick(g.away_team)} {am(g.trigger_away_ml)} or {nick(g.home_team)} {am(g.trigger_home_ml)}
                </div>
              )}
            </>
          )}
          {play && call && <div className="text-[11px] mt-0.5 text-muted-foreground">📣 {call}</div>}
        </button>
        <div className="flex flex-col items-end justify-between shrink-0">
          {play
            ? <span className="text-[10px] font-black px-1.5 py-0.5 rounded text-black" style={{ backgroundColor: GOLD }}>PLAY</span>
            : g.watch ? <span className="text-[10px] font-bold px-1.5 py-0.5 rounded border" style={{ borderColor: GOLD, color: "hsl(var(--bv-accent-text))" }}>WATCH</span>
            : <span className="text-[10px] text-muted-foreground">CALL</span>}
          <button onClick={() => star(g)} aria-label={w ? "Stop watching" : "Watch this game"} className="p-1 -mr-1">
            <Star className="w-4 h-4" style={w ? { color: GOLD, fill: GOLD } : { color: "hsl(var(--muted-foreground))" }} />
          </button>
        </div>
      </div>
    );
  };

  const updated = games.reduce((m, g) => (g.updated_at > m ? g.updated_at : m), "");
  const restShown = showAll ? rest : rest.slice(0, 4);

  return (
    <Card className="p-4 border-primary/20 space-y-3 overflow-hidden">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-bold">🎲 Bobby's Board</h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            <b className="text-foreground">{plays.length}</b> {plays.length === 1 ? "play" : "plays"} ·{" "}
            <b className="text-foreground">{watch.length}</b> on watch · <b className="text-foreground">{games.length}</b> calls
          </p>
        </div>
        {signedIn && (
          <button
            onClick={() => { setShowAlerts(s => !s); markAlertsSeen(); }}
            className="relative flex items-center justify-center w-9 h-9 rounded-full border border-border/60"
            aria-label={`Alerts${unseen ? `, ${unseen} new` : ""}`}
          >
            <Bell className="w-4 h-4" />
            {unseen > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-black text-black flex items-center justify-center" style={{ backgroundColor: GOLD }}>{unseen}</span>
            )}
          </button>
        )}
      </div>

      {topTonight.length > 0 && (
        <div className="space-y-2">
          <p className="text-[11px] font-bold tracking-widest text-muted-foreground">⭐ TONIGHT'S TOP 3</p>
          {topTonight.map(g => {
            const tierColor = TIER_COLOR[g.verdict ?? ""];
            const bp = bestPriceFor(g);
            return (
              <button
                key={g.game_id}
                onClick={() => open(g)}
                className="w-full flex items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-left"
                style={tierColor ? { borderColor: tierColor, background: `${tierColor}12` } : undefined}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-sm font-semibold min-w-0">
                    <span className="shrink-0">{EMOJI[g.sport] ?? "🎲"}</span>
                    <span className="truncate">{nick(g.away_team)} @ {nick(g.home_team)}</span>
                  </div>
                  <div className="text-xs mt-0.5 font-bold truncate" style={tierColor ? { color: tierColor } : { color: "hsl(var(--bv-accent-text))" }}>
                    {bp ? <>{nick(bp.side)} ML {am(bp.price)} · {bp.book}</> : "No price yet"}
                  </div>
                </div>
                <span
                  className="shrink-0 text-[10px] font-black px-1.5 py-0.5 rounded"
                  style={tierColor ? { backgroundColor: tierColor, color: "#000" } : { border: "1px solid hsl(var(--border))", color: "hsl(var(--muted-foreground))" }}
                >
                  {tierColor ? `+${g.best_edge}%` : "best price, no edge"}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {showAlerts && (
        <div className="rounded-lg bg-secondary/50 p-3 space-y-2">
          <p className="text-xs font-bold">🔔 Alerts for games you watch</p>
          {alerts.length === 0 ? (
            <p className="text-xs text-muted-foreground">Nothing yet. Tap ☆ on a game and you'll see an alert here when a book hits Bobby's number.</p>
          ) : alerts.map(a => (
            <div key={a.id} className="text-xs leading-snug">
              <b>{nick(a.side)} ML {am(a.price)}</b> at {a.book}: Bobby's number was {am(a.trigger_price)}
              <span className="text-muted-foreground"> · {nick(a.away_team)} @ {nick(a.home_team)} · {ago(a.created_at)}</span>
            </div>
          ))}
        </div>
      )}

      {plays.length > 0 && (
        <div className="space-y-2">
          <p className="text-[11px] font-bold tracking-widest" style={{ color: "hsl(var(--bv-accent-text))" }}>🔥 PLAYS: A BOOK IS OFF THE MARKET</p>
          {plays.map(g => <Row key={g.game_id} g={g} />)}
        </div>
      )}
      {watch.length > 0 && (
        <div className="space-y-2">
          <p className="text-[11px] font-bold tracking-widest text-muted-foreground">👀 ON WATCH: CLOSE TO BOBBY'S NUMBER</p>
          {watch.map(g => <Row key={g.game_id} g={g} />)}
        </div>
      )}
      {rest.length > 0 && (
        <div className="space-y-2">
          <p className="text-[11px] font-bold tracking-widest text-muted-foreground">📣 BOBBY'S CALLS: TAP FOR HIS LEAN</p>
          {restShown.map(g => <Row key={g.game_id} g={g} />)}
          {rest.length > 4 && (
            <button onClick={() => setShowAll(s => !s)} className="w-full flex items-center justify-center gap-1 text-xs text-muted-foreground py-1">
              {showAll ? <>Show less <ChevronUp className="w-3.5 h-3.5" /></> : <>Show all {rest.length} <ChevronDown className="w-3.5 h-3.5" /></>}
            </button>
          )}
        </div>
      )}
      <p className="text-[10px] text-muted-foreground">
        Plays = a sportsbook price better than the consensus of {Math.max(...games.map(g => g.books_count ?? 0))} books. Calls are projected scores, not bets. Updated {ago(updated)}.
      </p>
    </Card>
  );
};
