import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useOddsApi } from '@/hooks/use-odds-api';
import { usePickTiers, type PickTier } from '@/hooks/use-pick-tiers';
import { toLocalYmd } from '@/lib/dates';
import { LIVE_SUPPORTED } from '@/lib/live-edge';
import { RefreshCw, Clock, AlertCircle } from 'lucide-react';

// Bobby's four-tier read -> pill styling. Strong green, Lean gold, Fair grey, Stay Away red.
const TIER_PILL: Record<PickTier, { className: string; style?: Record<string, string> }> = {
  'Strong Play': { className: 'border-win/40 text-win' },
  'Lean':        { className: '', style: { borderColor: 'rgba(245,161,0,0.5)', color: '#F5A100' } },
  'Fair Line':   { className: 'border-muted-foreground/30 text-muted-foreground' },
  'Stay Away':   { className: 'border-loss/40 text-loss' },
};

export interface GameOdds {
  team1: string;
  team2: string;
  ml1: string;
  ml2: string;
  draw?: string;
  spread1?: string;
  spread2?: string;
  confidence?: string;
  /** Set when the game has kicked off — routes the tap to an in-game live pick. */
  live?: boolean;
  gameId?: string;
  commenceTime?: string;
}

type LiveOddsSport = "Soccer" | "NHL" | "WNBA" | "MLB" | "NFL" | "NCAAFB" | "NBA" | "NCAAB";

interface LiveOddsProps {
  sport?: LiveOddsSport;
  onGameSelect?: (teams: string, date: string, odds?: GameOdds, sport?: LiveOddsSport) => void;
}

export const LiveOdds = ({ sport = "NBA", onGameSelect }: LiveOddsProps = {}) => {
  const { games, loading, error, lastUpdated, fetchOdds, hasApiKey } = useOddsApi(sport);
  const { tierFor } = usePickTiers(sport);

  const mockGames = [
    {
      id: 'mock1',
      team1: 'Lakers',
      team2: 'Celtics',
      odds1: '+110',
      odds2: '-130',
      confidence: 'Medium',
      status: 'neutral',
      sport: 'NBA',
      commence_time: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
    },
    {
      id: 'mock2',
      team1: 'Warriors',
      team2: 'Bucks',
      odds1: '-120',
      odds2: '+100',
      confidence: 'High',
      status: 'win',
      sport: 'NBA',
      commence_time: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString(),
    },
    {
      id: 'mock3',
      team1: 'Heat',
      team2: 'Nets',
      odds1: '-150',
      odds2: '+130',
      confidence: 'High',
      status: 'win',
      sport: 'NBA',
      commence_time: new Date(Date.now() + 4 * 60 * 60 * 1000).toISOString(),
    },
  ];

  const formatTime = (isoString: string) => {
    const date = new Date(isoString);
    const now = new Date();
    const diffMinutes = Math.floor((date.getTime() - now.getTime()) / (1000 * 60));
    if (diffMinutes < 0) return 'Live';
    if (diffMinutes < 60) return `${diffMinutes}m`;
    if (diffMinutes < 1440) return `${Math.floor(diffMinutes / 60)}h`;
    return date.toLocaleDateString();
  };

  const sportLabel = (sport: string) => {
    if (sport === 'MLB') return 'MLB';
    if (sport === 'NFL') return 'NFL';
    if (sport.includes('NCAAF') || sport.includes('College')) return 'CFB';
    if (sport === 'Soccer' || sport.toLowerCase().includes('soccer') || sport.toLowerCase().includes('fifa') || sport.toLowerCase().includes('world cup')) return 'Soccer';
    return sport;
  };

  const GameCard = ({ game }: { game: typeof mockGames[0] & { draw?: string; spread1?: string; spread2?: string } }) => {
    // Started games get an in-game live pick (moneyline value vs. game state)
    // instead of a pregame pick. Soccer's 3-way line isn't supported live yet.
    const kickoffPassed = new Date(game.commence_time).getTime() <= Date.now();
    const liveSupported = LIVE_SUPPORTED.includes(sport);
    const interactive = !!onGameSelect && (!kickoffPassed || liveSupported);
    const handleTap = () => {
      if (!interactive || !onGameSelect) return;
      const teams = `${game.team1} vs ${game.team2}`;
      // Local calendar day of kickoff via the shared helper — never the UTC date.
      const date = toLocalYmd(game.commence_time);
      const odds: GameOdds = {
        team1: game.team1,
        team2: game.team2,
        ml1: game.odds1,
        ml2: game.odds2,
        draw: 'draw' in game ? game.draw : undefined,
        spread1: 'spread1' in game ? game.spread1 : undefined,
        spread2: 'spread2' in game ? game.spread2 : undefined,
        confidence: 'confidence' in game ? String(game.confidence) : undefined,
        live: kickoffPassed,
        gameId: game.id,
        commenceTime: game.commence_time,
      };
      console.log("[LiveOdds] Game tapped:", teams, "| sport:", sport);
      onGameSelect(teams, date, odds, sport);
    };

    return (
      <div
        onClick={handleTap}
        className={`p-3 rounded-lg border space-y-2 overflow-x-hidden w-full transition-all duration-150
          ${interactive
            ? 'cursor-pointer bg-secondary/30 border-border/50 hover:border-primary/60 hover:bg-primary/5 active:scale-[0.98] active:border-primary'
            : 'bg-secondary/30 border-border/50'
          }`}
        style={interactive ? { boxShadow: undefined } : undefined}
        onMouseEnter={e => { if (interactive) (e.currentTarget as HTMLDivElement).style.boxShadow = '0 0 0 1px rgba(245,161,0,0.4)'; }}
        onMouseLeave={e => { (e.currentTarget as HTMLDivElement).style.boxShadow = ''; }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs font-medium min-w-0 flex-1">
            <span className="font-semibold">{game.team1}</span>
            <span className="text-muted-foreground"> vs </span>
            <span className="font-semibold">{game.team2}</span>
          </div>
          <div className="flex items-center gap-1 text-xs text-muted-foreground shrink-0">
            <Clock className="w-3 h-3" />
            {formatTime(game.commence_time)}
          </div>
        </div>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 text-xs text-muted-foreground flex-wrap">
            <span>{game.odds1}</span>
            <span>/</span>
            <span>{game.odds2}</span>
            {'draw' in game && game.draw && (
              <>
                <span>/</span>
                <span className="text-muted-foreground/70">Draw {game.draw}</span>
              </>
            )}
            <span className="text-[10px] bg-primary/20 text-primary px-1 rounded">ML</span>
            {'spread1' in game && game.spread1 && game.spread1 !== 'N/A' && 'spread2' in game && game.spread2 && game.spread2 !== 'N/A' && (
              <>
                <span className="ml-1">{game.spread1}/{game.spread2}</span>
                <span className="text-[10px] bg-accent/20 text-accent px-1 rounded">SPR</span>
              </>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {/* Tier pill from the most recent pick_log row (30-min freshness). No pick -> no pill. */}
            {(() => {
              const tier = tierFor(game.team1, game.team2);
              if (!tier) return null;
              const p = TIER_PILL[tier];
              return (
                <Badge variant="outline" className={`text-[10px] px-1.5 py-0 ${p.className}`} style={p.style}>
                  {tier}
                </Badge>
              );
            })()}
            <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-muted-foreground/30">
              {sportLabel(game.sport)}
            </Badge>
          </div>
        </div>
        {onGameSelect && (
          <div className="flex justify-end pt-0.5">
            {interactive && kickoffPassed ? (
              <span className="flex items-center gap-1.5 text-[11px] font-bold text-loss">
                <span className="relative flex w-2 h-2">
                  <span className="absolute inline-flex w-full h-full rounded-full bg-loss opacity-60 animate-ping" />
                  <span className="relative inline-flex w-2 h-2 rounded-full bg-loss" />
                </span>
                Live Pick →
              </span>
            ) : interactive ? (
              <span className="text-[11px] font-bold" style={{ color: 'hsl(var(--bv-accent-text))' }}>Get Pick →</span>
            ) : (
              <span className="text-[11px] font-medium text-muted-foreground">Started — live picks coming for {sport}</span>
            )}
          </div>
        )}
      </div>
    );
  };

  if (!hasApiKey) {
    return (
      <div className="space-y-3">
        <div className="flex items-center justify-center p-6 bg-secondary/30 rounded-lg border border-border/50">
          <div className="text-center space-y-2">
            <AlertCircle className="w-6 h-6 text-muted-foreground mx-auto" />
            <div className="text-sm font-medium">Live Odds Unavailable</div>
            <div className="text-xs text-muted-foreground">Set VITE_ODDS_API_KEY to enable</div>
          </div>
        </div>
        <div className="space-y-2">
          {mockGames.map((game) => <GameCard key={game.id} game={game} />)}
        </div>
      </div>
    );
  }

  if (loading && games.length === 0) {
    return (
      <div className="space-y-2">
        {[1, 2, 3].map((i) => (
          <div key={i} className="p-3 bg-secondary/30 rounded-lg border border-border/50 animate-pulse space-y-2">
            <div className="h-3 w-3/4 bg-muted rounded" />
            <div className="h-3 w-1/2 bg-muted rounded" />
          </div>
        ))}
      </div>
    );
  }

  if (error && games.length === 0) {
    return (
      <div className="space-y-2">
        <div className="flex items-center gap-2 p-3 bg-loss/10 border border-loss/20 rounded-lg text-loss">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span className="text-xs font-medium">
            {error.includes('quota') ? 'API quota exceeded' : error}
          </span>
        </div>
        <div className="flex items-center justify-center p-6 bg-secondary/30 rounded-lg border border-border/50">
          <div className="text-center space-y-1">
            <Clock className="w-5 h-5 text-muted-foreground mx-auto" />
            <div className="text-xs text-muted-foreground">No games available right now</div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 min-w-0">
          {loading && <RefreshCw className="w-3 h-3 animate-spin text-primary shrink-0" />}
          {!loading && lastUpdated && (
            <span className="text-[10px] text-muted-foreground truncate">
              Updated {lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </span>
          )}
          {error && (
            <div className="text-xs text-loss flex items-center gap-1">
              <AlertCircle className="w-3 h-3 shrink-0" />
              <span className="truncate">{error}</span>
            </div>
          )}
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={fetchOdds}
          disabled={loading}
          className="text-xs h-7 shrink-0"
        >
          <RefreshCw className={`w-3 h-3 mr-1 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      {games.map((game) => <GameCard key={game.id} game={game} />)}

      {games.length === 0 && !loading && !error && (
        <div className="flex items-center justify-center p-6 bg-secondary/30 rounded-lg border border-border/50">
          <div className="text-center space-y-1">
            <Clock className="w-5 h-5 text-muted-foreground mx-auto" />
            <div className="text-xs text-muted-foreground">No games available right now</div>
          </div>
        </div>
      )}
    </div>
  );
};
