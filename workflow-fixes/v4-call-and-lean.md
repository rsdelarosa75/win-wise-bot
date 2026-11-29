# v4: Bobby's Call + Lean (NFL and NCAAFB)

Every game now gets an opinion, while staying honest about what counts as an edge:
- **📣 Bobby's Call:** projected score from the market's spread and total. Code computes it.
- **👀 Bobby's Lean:** on games with no price edge, Bobby picks one side's spread for game
  reasons (injuries, rest, matchups, weather). It is labeled as a lean, Low confidence, *not an edge*.
- **Play:** unchanged. Only a real price edge, naming the book.

The app (PR #14, `live-picks`) shows the Call and Lean as cards and saves Plays and Leans
with separate records in the Tracker.

## 1. Code nodes: paste over the whole node
| Workflow | Node | File |
|---|---|---|
| NFL | Market Value | `nfl-v3/1-market-value.js` |
| NFL | Match NFL Odds | `nfl-v3/2-match-nfl-odds.js` |
| NCAAFB | CFB Market Value | `ncaafb-v3/1-cfb-market-value.js` |
| NCAAFB | Match CFB Odds | `ncaafb-v3/2-match-cfb-odds.js` |

These add `call_str`, `lean_options`, `is_play`, `proj_home`/`proj_away`, and `consensus_total`.

## 2. Odds requests: add totals
In **Get NFL Odds** and **Get CFB Odds**, change `markets=h2h,spreads` to
`markets=h2h,spreads,totals`. This costs one extra credit per call. Without it, the call uses a
league-average total and says so.

## 3. Prompt edits (apply to the LIVE user message; keep the leak fix)
Put the rules in the **internal-only instruction block**, never in the output template:

> BOBBY'S CALL (internal guidance): MARKET VALUE gives a projected score ("BOBBY CALL"). Output it verbatim on the call line. It is the market's expected result, not a bet; never present it as value.
>
> LEAN (internal guidance): if `is_play` is false, choose exactly ONE of the LEAN OPTIONS, copied verbatim, based on game factors (injuries, rest, matchup, weather), and give a one-sentence reason. A lean is not an edge: never call it value, never give it a price edge, and always label it "(lean, not an edge)". If `is_play` is true, skip the lean line; the play is the pick.

Then add these **output lines** right after the headline block. The template text only; the
condition is evaluated in the expression, so nothing instructional reaches the model's output:

```js
'📣 **BOBBY\'S CALL:** ' + (mv.call_str || 'n/a'),
...(mv.is_play ? [] : ['👀 **BOBBY\'S LEAN:** <one option from: ' + (mv.lean_options || []).join(' OR ') + '> — <one-sentence reason> (lean, not an edge)']),
```
- **NFL:** the template is an array joined by newline, so add the two entries after `(mv.headline_str || …)`.
- **NCAAFB:** the template is string concatenation, so add the same two lines (each followed by `'\n\n' +`) after the headline block and before `🎯 **BOBBY'S PICK:**`.

**NFL PICK_JSON footer:** add `"lean":"the lean option you chose, or none"`.

The leak-strip safety net in Parse Footer and the CFB cleanup node should also strip any line containing `<one option from:` in case the model echoes the placeholder.

## 4. Test
Run each webhook 3 times on a NO EDGE game and check that:
- the `BOBBY'S CALL` line matches MARKET VALUE exactly,
- exactly one `BOBBY'S LEAN` line appears, with a spread from LEAN OPTIONS and "(lean, not an edge)",
- no `RULE:`, `internal guidance` or `<one option from:` text leaks into the response.
