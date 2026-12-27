import React, { useMemo, useState } from "react";
import { ChevronLeft } from "lucide-react";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { Card, CardContent } from "@/components/ui/card";
import { usePicks } from "@/hooks/use-picks";
import type { SavedPick } from "@/hooks/use-picks";

const getUnits = (confidence: string | null): number => {
  if (confidence === "High") return 3;
  if (confidence === "Medium") return 2;
  return 1;
};

const fmtUnits = (u: number) =>
  u > 0 ? `+${u.toFixed(1)}u` : u < 0 ? `${u.toFixed(1)}u` : "0u";

const fmtPct = (n: number) =>
  n > 0 ? `+${n.toFixed(1)}%` : n < 0 ? `${n.toFixed(1)}%` : "0%";

/** Picks are newest-first from Supabase; streak = current run from most recent settled pick */
const computeStreak = (picksNewestFirst: SavedPick[]): string => {
  const settled = picksNewestFirst.filter(
    (p) => p.result === "win" || p.result === "loss"
  );
  if (!settled.length) return "—";
  const first = settled[0].result!;
  let n = 0;
  for (const p of settled) {
    if (p.result === first) n++;
    else break;
  }
  return `${first === "win" ? "W" : "L"}${n}`;
};

const ChartTooltip = ({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{ value: number }>;
  label?: string;
}) => {
  if (!active || !payload?.length) return null;
  const val = payload[0].value;
  return (
    <div className="rounded-lg border border-border bg-card px-3 py-2 text-xs shadow-xl">
      <p className="mb-0.5 text-muted-foreground">{label}</p>
      <p className="font-bold tabular-nums" style={{ color: "hsl(var(--bv-accent-text))" }}>
        {fmtUnits(val)}
      </p>
    </div>
  );
};

interface TrackerProps {
  onBack?: () => void;
}

const Tracker = ({ onBack }: TrackerProps = {}) => {
  const { picks: allPicks, loading, updateResult } = usePicks();
  // Plays (price edges), Best Bets (code-picked, no edge) and Leans (Bobby's opinion
  // on a pass) keep separate records so they can be compared against each other.
  const [kind, setKind] = useState<"all" | "play" | "bestbet" | "lean">("all");
  const isLean = (bt: string | null) => (bt ?? "").toLowerCase().startsWith("lean");
  const isBestBet = (bt: string | null) => (bt ?? "").toLowerCase().startsWith("best bet");
  const isPlayType = (bt: string | null) => !isLean(bt) && !isBestBet(bt);
  const filterByKind = (list: SavedPick[], k: typeof kind) =>
    k === "all" ? list
    : k === "lean" ? list.filter((p) => isLean(p.bet_type))
    : k === "bestbet" ? list.filter((p) => isBestBet(p.bet_type))
    : list.filter((p) => isPlayType(p.bet_type));
  const picks = useMemo(() => filterByKind(allPicks, kind), [allPicks, kind]);

  const wins = useMemo(
    () => picks.filter((p) => p.result === "win").length,
    [picks]
  );
  const losses = useMemo(
    () => picks.filter((p) => p.result === "loss").length,
    [picks]
  );

  const unitsWon = useMemo(
    () =>
      picks
        .filter((p) => p.result === "win")
        .reduce((s, p) => s + getUnits(p.confidence), 0),
    [picks]
  );
  const unitsLost = useMemo(
    () =>
      picks
        .filter((p) => p.result === "loss")
        .reduce((s, p) => s + getUnits(p.confidence), 0),
    [picks]
  );
  const netUnits = +((unitsWon - unitsLost).toFixed(2));

  const totalWagered = useMemo(
    () =>
      picks
        .filter((p) => p.result === "win" || p.result === "loss")
        .reduce((s, p) => s + getUnits(p.confidence), 0),
    [picks]
  );
  const settledCount = wins + losses;
  const roi =
    totalWagered > 0 ? +((netUnits / totalWagered) * 100).toFixed(1) : null;

  const streakStr = useMemo(() => computeStreak(picks), [picks]);

  // Closing line value: the fastest honest read on whether the edges are real.
  const clv = useMemo(() => {
    const g = picks.filter((p) => p.clv_status === "graded" && typeof p.clv_pts === "number");
    if (!g.length) return null;
    const avg = g.reduce((s, p) => s + (p.clv_pts as number), 0) / g.length;
    const beat = g.filter((p) => (p.clv_pts as number) > 0).length;
    return { n: g.length, avg, beat, pending: picks.filter((p) => p.clv_status === "pending" || p.clv_status == null).length };
  }, [picks]);

  const chartData = useMemo(() => {
    const chronological = [...picks]
      .filter((p) => p.result === "win" || p.result === "loss")
      .sort(
        (a, b) =>
          new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
      );
    let running = 0;
    return chronological.map((p) => {
      const u = getUnits(p.confidence);
      running = +(running + (p.result === "win" ? u : -u)).toFixed(2);
      return {
        date: new Date(p.created_at).toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
        }),
        units: running,
      };
    });
  }, [picks]);

  if (loading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    );
  }

  return (
    <div style={{ height: '100dvh', overflowY: 'auto', WebkitOverflowScrolling: 'touch' } as React.CSSProperties}>
    <div className="w-full space-y-5 overflow-x-hidden px-4 pb-28 pt-4">
      <div className="flex items-center gap-1">
        <button
          onClick={onBack}
          className="flex items-center justify-center w-10 h-10 rounded-full hover:bg-white/10 transition-colors -ml-1"
          aria-label="Back to Home"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>
        <h1 className="text-2xl font-bold">Season Tracker</h1>
      </div>

      {/* Plays vs Best Bets vs Leans */}
      <div className="flex gap-2" role="tablist" aria-label="Record type">
        {([["all", "All"], ["play", "🎲 Plays"], ["bestbet", "🎯 Best Bets"], ["lean", "👀 Leans"]] as const).map(([k, label]) => (
          <button
            key={k}
            role="tab"
            aria-selected={kind === k}
            onClick={() => setKind(k)}
            className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-all ${
              kind === k ? "bg-primary text-primary-foreground border-primary" : "bg-background/50 text-muted-foreground border-border/50"
            }`}
          >
            {label} <span className="opacity-70">({filterByKind(allPicks, k).length})</span>
          </button>
        ))}
      </div>
      {kind === "lean" && (
        <p className="text-[11px] text-muted-foreground -mt-3">Leans are Bobby's opinion on games with no price edge. Plays should beat leans over time; this is how you check.</p>
      )}
      {kind === "bestbet" && (
        <p className="text-[11px] text-muted-foreground -mt-3">Best Bets are code-picked on no-edge games — the single best price on the board, not a mispricing. Compare their CLV against Plays and Leans.</p>
      )}

      {/* HEADER STATS — 4 cards */}
      <div className="grid grid-cols-2 gap-2">
        <div className="flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-card p-3">
          <span className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
            Overall Record
          </span>
          <span className="text-xl font-black tabular-nums leading-none text-foreground">
            {wins}-{losses}
          </span>
          <span className="text-[10px] text-muted-foreground">W-L</span>
        </div>

        <div className="flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-card p-3">
          <span className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
            Units
          </span>
          <span
            className="text-xl font-black tabular-nums leading-none"
            style={{
              color:
                netUnits > 0 ? "#F5A100" : netUnits < 0 ? "#ef4444" : "#888888",
            }}
          >
            {fmtUnits(netUnits)}
          </span>
          <span className="text-[10px] text-muted-foreground">net</span>
        </div>

        <div className="flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-card p-3">
          <span className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
            ROI
          </span>
          <span
            className="text-xl font-black tabular-nums leading-none"
            style={{
              color:
                roi == null
                  ? "#888888"
                  : roi > 0
                    ? "#F5A100"
                    : roi < 0
                      ? "#ef4444"
                      : "#888888",
            }}
          >
            {roi == null ? "—" : fmtPct(roi)}
          </span>
          <span className="text-[10px] text-muted-foreground">return</span>
        </div>

        <div className="flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-card p-3">
          <span className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
            Streak
          </span>
          <span className="text-xl font-black tabular-nums leading-none text-primary">
            {streakStr}
          </span>
          <span className="text-[10px] text-muted-foreground">current</span>
        </div>
      </div>

      {/* CLOSING LINE VALUE */}
      <div className="rounded-xl border border-border bg-card p-3 space-y-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
            Closing line value
          </span>
          {clv && (
            <span className="text-[10px] text-muted-foreground tabular-nums">
              beat the close {clv.beat} of {clv.n}
            </span>
          )}
        </div>
        {clv ? (
          <span
            className="block text-xl font-black tabular-nums leading-none"
            style={{ color: clv.avg > 0 ? "#F5A100" : clv.avg < 0 ? "#ef4444" : "#888888" }}
          >
            {fmtPct(clv.avg)} <span className="text-[10px] font-semibold text-muted-foreground">avg per pick</span>
          </span>
        ) : (
          <span className="block text-sm font-semibold text-muted-foreground">Grading starts when your saved games tip off</span>
        )}
        <p className="text-[10px] leading-relaxed text-muted-foreground">
          How your price compared with the final market before the game. Positive over a few hundred picks
          means real edges, even through losing streaks.{clv && clv.n < 100 ? ` ${clv.n} graded so far; it gets trustworthy past ~100.` : ""}
        </p>
      </div>

      {/* PERFORMANCE CHART */}
      {chartData.length > 0 && (
        <Card className="overflow-hidden border-border/50 bg-black/40">
          <CardContent className="px-2 pb-3 pt-4">
            <p className="mb-3 px-2 text-xs font-bold uppercase tracking-widest text-muted-foreground">
              Cumulative units
            </p>
            <div className="h-[200px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={chartData}
                  margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="#2A2A2A"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="date"
                    tick={{ fill: "#888888", fontSize: 10 }}
                    tickLine={false}
                    axisLine={false}
                    interval="preserveStartEnd"
                  />
                  <YAxis
                    tick={{ fill: "#888888", fontSize: 10 }}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(v) => `${v}u`}
                  />
                  <Tooltip content={<ChartTooltip />} />
                  <Line
                    type="monotone"
                    dataKey="units"
                    stroke="#F5A100"
                    strokeWidth={2}
                    dot={{ r: 3, fill: "#F5A100", strokeWidth: 0 }}
                    activeDot={{ r: 5, fill: "#F5A100" }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      )}

      {/* PICKS HISTORY */}
      {picks.length === 0 ? (
        <Card className="border-border/40">
          <CardContent className="space-y-2 py-12 text-center">
            <p className="text-3xl">📊</p>
            <p className="text-sm font-semibold">No picks saved yet</p>
            <p className="text-xs text-muted-foreground">
              Save picks from the Edge Finder to build your season tracker
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold uppercase tracking-widest text-muted-foreground">
              Picks history
            </h2>
            <span className="text-xs text-muted-foreground">
              {picks.length} picks · newest first
            </span>
          </div>

          {picks.map((pick) => {
            const u = getUnits(pick.confidence);
            const unitDisplay =
              pick.result === "win"  ? `+${u}u` :
              pick.result === "loss" ? `-${u}u` :
              pick.result === "push" ? "0u"     : "—";
            const unitColor =
              pick.result === "win"  ? "#22c55e" :
              pick.result === "loss" ? "#ef4444" :
              pick.result === "push" ? "#a3a3a3" : "#737373";
            const date = new Date(pick.created_at).toLocaleDateString("en-US", {
              month: "short", day: "numeric", year: "numeric",
            });

            return (
              <div
                key={pick.id}
                className="rounded-xl border border-border/50 bg-card/60 p-3 space-y-2.5"
              >
                {/* Top row: date · sport badge · units */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-[10px] text-muted-foreground shrink-0">{date}</span>
                    {pick.sport && (
                      <span className="text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded-md bg-primary/10 text-primary shrink-0">
                        {pick.sport}
                      </span>
                    )}
                  </div>
                  <span
                    className="text-sm font-black tabular-nums shrink-0"
                    style={{ color: unitColor }}
                  >
                    {unitDisplay}
                  </span>
                </div>

                {/* Matchup */}
                <p className="text-xs font-semibold text-foreground leading-snug">{pick.teams}</p>

                {/* Pick */}
                {pick.pick && (
                  <p
                    className="text-xs leading-snug line-clamp-2"
                    style={{ color: "hsl(var(--bv-accent-text))" }}
                  >
                    {pick.pick}
                  </p>
                )}

                {/* Confidence + result buttons */}
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span className="text-[10px] text-muted-foreground shrink-0">
                    {pick.confidence ?? "—"} · {u}u
                    {pick.clv_status === "graded" && typeof pick.clv_pts === "number" && (
                      <span
                        className="ml-1.5 font-bold tabular-nums"
                        style={{ color: pick.clv_pts > 0 ? "#22c55e" : pick.clv_pts < 0 ? "#ef4444" : "#a3a3a3" }}
                        title={`Closing fair ${pick.close_fair ?? "—"}%${pick.close_line != null ? ` · closed at ${pick.close_line > 0 ? "+" : ""}${pick.close_line}` : ""}${pick.clv_price_assumed ? " · price assumed -110" : ""}`}
                      >
                        CLV {fmtPct(pick.clv_pts)}
                      </span>
                    )}
                    {pick.clv_status === "pending" && <span className="ml-1.5 opacity-70">CLV pending</span>}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => updateResult(pick.id, "win")}
                      className={`min-h-[36px] min-w-[48px] rounded-md border px-2 text-[10px] font-bold uppercase transition-colors ${
                        pick.result === "win"
                          ? "border-green-500/60 bg-green-500/20 text-green-400"
                          : "border-border/60 text-muted-foreground hover:border-green-500/40"
                      }`}
                    >
                      Win
                    </button>
                    <button
                      type="button"
                      onClick={() => updateResult(pick.id, "loss")}
                      className={`min-h-[36px] min-w-[48px] rounded-md border px-2 text-[10px] font-bold uppercase transition-colors ${
                        pick.result === "loss"
                          ? "border-red-500/60 bg-red-500/20 text-red-400"
                          : "border-border/60 text-muted-foreground hover:border-red-500/40"
                      }`}
                    >
                      Loss
                    </button>
                    <button
                      type="button"
                      onClick={() => updateResult(pick.id, null)}
                      className={`min-h-[36px] min-w-[56px] rounded-md border px-2 text-[10px] font-bold uppercase transition-colors ${
                        pick.result == null
                          ? "border-slate-500/60 bg-slate-500/15 text-slate-300"
                          : "border-border/60 text-muted-foreground hover:border-slate-500/40"
                      }`}
                    >
                      Pend
                    </button>
                  </div>
                </div>
              </div>
            );
          })}

          <p className="text-[10px] leading-relaxed text-muted-foreground">
            High = 3u · Medium = 2u · Low = 1u. Tap Win/Loss to update stats and chart.
          </p>
        </div>
      )}
    </div>
    </div>
  );
};

export default Tracker;
