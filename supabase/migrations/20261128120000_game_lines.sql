-- Pregame lines saved before kickoff by the snapshot job
-- (.github/workflows/snapshot-lines.yml, every 15 min). Live picks use them
-- as the pregame anchor for every user, not just devices that saw the line.
create table if not exists public.game_lines (
  game_id        text primary key,            -- The Odds API event id
  sport          text not null,               -- NFL | NCAAFB | NBA | WNBA | NHL | MLB
  away_team      text not null,
  home_team      text not null,
  commence_time  timestamptz not null,
  away_ml        integer,
  home_ml        integer,
  total          numeric,
  book           text,
  open_away_ml   integer,                     -- first line we saved
  open_home_ml   integer,
  updated_at     timestamptz not null default now()  -- last pre-kickoff save
);

create index if not exists game_lines_commence_idx on public.game_lines (commence_time);

alter table public.game_lines enable row level security;

-- Anyone signed in or not may read lines (they're public odds). Only the
-- service role (the snapshot job) writes; it bypasses RLS, so no write policy.
drop policy if exists "game_lines are readable" on public.game_lines;
create policy "game_lines are readable" on public.game_lines for select using (true);
