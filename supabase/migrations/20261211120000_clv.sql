-- Closing line value (CLV). Graded by scripts/grade-clv.mjs after each line snapshot.

-- Closing consensus, saved on every pregame snapshot (the last one before start is the close).
alter table public.game_lines
  add column if not exists close_fair_home        numeric,  -- Shin-devigged consensus moneyline, home win prob 0-1
  add column if not exists close_home_spread      numeric,  -- consensus (median) home spread
  add column if not exists close_home_spread_fair numeric,  -- devigged prob home covers at that spread, 0-1
  add column if not exists close_total            numeric,  -- consensus (median) total
  add column if not exists close_over_fair        numeric,  -- devigged prob of the over at that total, 0-1
  add column if not exists close_books            integer;

-- Tracker picks.
alter table public.saved_picks
  add column if not exists game_id            text,
  add column if not exists clv_market         text,         -- moneyline | spread | total
  add column if not exists clv_side           text,
  add column if not exists clv_line           numeric,
  add column if not exists clv_price          integer,
  add column if not exists clv_price_assumed  boolean,      -- old spread picks saved without a price (-110 assumed)
  add column if not exists close_line         numeric,      -- closing consensus line for your side
  add column if not exists close_fair         numeric,      -- closing fair win/cover prob of your bet at your line, 0-100
  add column if not exists clv_pts            numeric,      -- close_fair minus your break-even, in pts (+ = beat the close)
  add column if not exists clv_line_diff      numeric,      -- points better than the closing line (spreads/totals)
  add column if not exists clv_status         text,         -- pending | graded | no_close | unmatched | n/a
  add column if not exists clv_graded_at      timestamptz;

-- Every board play, graded too (engine-wide CLV, not just what you saved).
alter table public.board_alerts
  add column if not exists close_fair     numeric,
  add column if not exists clv_pts        numeric,
  add column if not exists clv_graded_at  timestamptz;
