import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/use-auth";

/** One game on Bobby's Board (written hourly by scripts/board-job.mjs). */
export interface BoardGame {
  game_id: string;
  sport: string;
  away_team: string;
  home_team: string;
  commence_time: string;
  books_count: number | null;
  fair_home: number | null;
  fair_away: number | null;
  best_home_ml: number | null;
  best_home_ml_book: string | null;
  best_away_ml: number | null;
  best_away_ml_book: string | null;
  proj_home: number | null;
  proj_away: number | null;
  verdict: string | null;
  play_side: string | null;
  play_price: number | null;
  play_book: string | null;
  play_edge: number | null;
  best_edge: number | null;
  trigger_home_ml: number | null;
  trigger_away_ml: number | null;
  watch: boolean;
  updated_at: string;
}

export interface BoardAlert {
  id: number;
  game_id: string;
  sport: string;
  away_team: string;
  home_team: string;
  commence_time: string;
  side: string;
  price: number | null;
  book: string | null;
  edge: number | null;
  verdict: string | null;
  trigger_price: number | null;
  created_at: string;
}

export const PLAY_VERDICTS = ["STRONG EDGE", "EDGE DETECTED", "SLIGHT VALUE"];
export const isBoardPlay = (g: Pick<BoardGame, "verdict">) => PLAY_VERDICTS.includes(g.verdict ?? "");

const SEEN_KEY = "bv_board_alerts_seen_v1";
const readSeen = (): number => { try { return parseInt(localStorage.getItem(SEEN_KEY) ?? "0", 10) || 0; } catch { return 0; } };

export function useBoard() {
  const { user } = useAuth();
  const [games, setGames] = useState<BoardGame[]>([]);
  const [watched, setWatched] = useState<Set<string>>(new Set());
  const [alerts, setAlerts] = useState<BoardAlert[]>([]);
  const [available, setAvailable] = useState(true); // false until the board tables exist
  const [loading, setLoading] = useState(true);
  const [seenAt, setSeenAt] = useState<number>(readSeen);

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from("game_board")
      .select("*")
      .gt("commence_time", new Date().toISOString())
      .order("commence_time", { ascending: true })
      .limit(200);
    if (error) { setAvailable(false); setLoading(false); return; }
    setAvailable(true);
    setGames((data ?? []) as BoardGame[]);

    if (user) {
      const { data: w } = await supabase.from("watchlist").select("game_id").eq("user_id", user.id);
      const ids = (w ?? []).map((r: { game_id: string }) => r.game_id);
      setWatched(new Set(ids));
      if (ids.length) {
        const since = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
        const { data: a } = await supabase
          .from("board_alerts").select("*").in("game_id", ids).gt("created_at", since)
          .order("created_at", { ascending: false });
        setAlerts((a ?? []) as BoardAlert[]);
      } else setAlerts([]);
    } else { setWatched(new Set()); setAlerts([]); }
    setLoading(false);
  }, [user]);

  useEffect(() => {
    load();
    const id = setInterval(load, 10 * 60 * 1000); // board updates hourly; recheck every 10 min
    return () => clearInterval(id);
  }, [load]);

  const toggleWatch = useCallback(async (gameId: string) => {
    if (!user) return false;
    const on = watched.has(gameId);
    setWatched(prev => { const n = new Set(prev); if (on) n.delete(gameId); else n.add(gameId); return n; });
    const res = on
      ? await supabase.from("watchlist").delete().eq("user_id", user.id).eq("game_id", gameId)
      : await supabase.from("watchlist").insert({ user_id: user.id, game_id: gameId });
    if (res.error) { load(); return false; }
    if (!on) load();
    return true;
  }, [user, watched, load]);

  const markAlertsSeen = useCallback(() => {
    const t = Date.now();
    try { localStorage.setItem(SEEN_KEY, String(t)); } catch { /* per-device convenience only */ }
    setSeenAt(t);
  }, []);

  const unseen = alerts.filter(a => new Date(a.created_at).getTime() > seenAt).length;
  return { games, watched, alerts, unseen, available, loading, toggleWatch, markAlertsSeen, reload: load, signedIn: !!user };
}
