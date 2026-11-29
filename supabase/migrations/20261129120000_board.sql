-- Bobby's Board: every upcoming game priced hourly by scripts/board-job.mjs.
create table if not exists public.game_board (
  game_id                text primary key,       -- The Odds API event id
  sport                  text not null,
  away_team              text not null,
  home_team              text not null,
  commence_time          timestamptz not null,
  books_count            integer,
  fair_home              numeric,                -- consensus devigged win %, 0-100
  fair_away              numeric,
  consensus_home_spread  numeric,
  consensus_total        numeric,
  best_home_ml           integer,
  best_home_ml_book      text,
  best_away_ml           integer,
  best_away_ml_book      text,
  proj_home              integer,                -- Bobby's Call (projected score)
  proj_away              integer,
  verdict                text,                   -- STRONG EDGE | EDGE DETECTED | SLIGHT VALUE | NO EDGE | NO ODDS
  play_side              text,
  play_price             integer,
  play_book              text,
  play_edge              numeric,
  best_edge              numeric,
  trigger_home_ml        integer,                -- "becomes a play at"
  trigger_away_ml        integer,
  watch                  boolean not null default false,
  updated_at             timestamptz not null default now()
);
create index if not exists game_board_commence_idx on public.game_board (commence_time);
alter table public.game_board enable row level security;
drop policy if exists "game_board is readable" on public.game_board;
create policy "game_board is readable" on public.game_board for select using (true);

-- First time each side of a game turns into a play.
create table if not exists public.board_alerts (
  id             bigserial primary key,
  game_id        text not null,
  sport          text not null,
  away_team      text not null,
  home_team      text not null,
  commence_time  timestamptz not null,
  side           text not null,
  price          integer,
  book           text,
  edge           numeric,
  verdict        text,
  trigger_price  integer,
  created_at     timestamptz not null default now(),
  unique (game_id, side)
);
create index if not exists board_alerts_created_idx on public.board_alerts (created_at desc);
alter table public.board_alerts enable row level security;
drop policy if exists "board_alerts are readable" on public.board_alerts;
create policy "board_alerts are readable" on public.board_alerts for select using (true);

-- Games a signed-in user is watching.
create table if not exists public.watchlist (
  user_id     uuid not null references auth.users (id) on delete cascade,
  game_id     text not null,
  created_at  timestamptz not null default now(),
  primary key (user_id, game_id)
);
alter table public.watchlist enable row level security;
drop policy if exists "watchlist: own rows" on public.watchlist;
create policy "watchlist: own rows" on public.watchlist
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
