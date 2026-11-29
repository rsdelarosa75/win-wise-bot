// Walk-forward backtest of the NFL power-rating model vs the market.
// Uses the exact Compute Ratings code from nfl-ratings-workflow.json, rebuilt
// week by week with only data available before each game.
//   node scripts/backtests/nfl-model-backtest.cjs 2026
const fs = require('fs'), path = require('path'), os = require('os');
const SEASON = parseInt(process.argv[2] || new Date().getFullYear(), 10);
const wf = JSON.parse(fs.readFileSync(path.join(__dirname, '../../nfl-ratings-workflow.json'), 'utf8'));
const code = wf.nodes.find(n => n.name === 'Compute Ratings').parameters.jsCode.split('// ===== n8n wrapper')[0];
const mod = { exports: {} }; new Function('module', code)(mod); const R = mod.exports;
const get = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(`${r.status} ${u}`); return r.text(); };
const stats = y => `https://github.com/nflverse/nflverse-data/releases/download/stats_team/stats_team_week_${y}.csv`;

(async () => {
  const games = await get('https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv');
  const csv = {}; for (const y of [SEASON - 2, SEASON - 1, SEASON]) csv[y] = await get(stats(y));
  const canon = t => ({ LAR: 'LA', OAK: 'LV', SD: 'LAC', STL: 'LA', WSH: 'WAS' }[t] || t);
  const gl = games.trim().split('\n'), gi = {}; gl[0].split(',').forEach((k, i) => (gi[k] = i));
  const rows = [];
  for (const S of [SEASON - 1, SEASON]) {
    const all = csv[S].trim().split('\n'), hdr = all[0], wk = hdr.split(',').indexOf('week');
    for (let w = 4; w <= 18; w++) {
      const cur = [hdr, ...all.slice(1).filter(l => +l.split(',')[wk] < w)].join('\n');
      const rt = {}; R.computeRatings(cur, csv[S - 1], games, S, S - 1).rows.forEach(r => (rt[r.team] = r.rating));
      for (const l of gl.slice(1)) {
        const c = l.split(','); if (+c[gi.season] !== S || +c[gi.week] !== w || c[gi.game_type] !== 'REG' || c[gi.result] === '') continue;
        const H = canon(c[gi.home_team]), A = canon(c[gi.away_team]), mk = parseFloat(c[gi.spread_line]);
        if (isNaN(mk) || rt[H] == null || rt[A] == null) continue;
        rows.push({ mk, model: rt[H] - rt[A] + 1.8, res: parseFloat(c[gi.result]) });
      }
    }
  }
  const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
  const ols = (x, y) => { const mx = mean(x), my = mean(y); let a = 0, b = 0; x.forEach((v, i) => { a += (v - mx) * (y[i] - my); b += (v - mx) ** 2; }); return a / b; };
  const slope = ols(rows.map(p => p.mk), rows.map(p => p.model));
  console.log(`Games (wk4+, ${SEASON - 1}-${SEASON}): ${rows.length}`);
  console.log(`Model margin = ${slope.toFixed(2)} x market margin (1.00 = same scale)`);
  console.log(`Avg miss: market ${mean(rows.map(p => Math.abs(p.res - p.mk))).toFixed(2)} | model ${mean(rows.map(p => Math.abs(p.res - p.model))).toFixed(2)}`);
  for (const thr of [3, 5]) {
    const bets = rows.filter(p => Math.abs(p.model - p.mk) >= thr && p.res !== p.mk);
    const wins = bets.filter(p => Math.sign(p.model - p.mk) === Math.sign(p.res - p.mk)).length;
    const dog = bets.filter(p => Math.abs(p.mk) >= 1 && Math.sign(p.model - p.mk) !== Math.sign(p.mk)).length;
    console.log(`Edge >= ${thr}: ${wins}-${bets.length - wins} ATS (${(100 * wins / bets.length).toFixed(1)}%), ${(100 * dog / bets.length).toFixed(0)}% on the dog. Break-even 52.4%.`);
  }
})();
