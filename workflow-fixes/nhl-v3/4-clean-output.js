// ===== Clean Output (NHL v3): last stop before Send Response.
// Safety net: strip any instruction text or unfilled template placeholder the
// model echoes, so it never reaches the app. Everything else passes through.
const LEAK = /^\s*(CRITICAL INSTRUCTIONS|internal guidance|-\s*The market is the baseline|-\s*Edges come only|-\s*Hockey is high-variance|-\s*The verdict in the HEADLINE|-\s*This game is a pass|-\s*This is a pass, but|-\s*When you name the bet|-\s*Lean: pick exactly|-\s*Lean: the lean line must copy|-\s*No lean line|-\s*Use the news below|-\s*Copy the headline|Write the answer using exactly this template)/i;
const PLACEHOLDER = /<(chosen lean option|one-sentence reason|2-3 sentences|3-4 lines|full team names|probable starters|either team|key injuries|2-3 per team|current roster|one line from MARKET VALUE)[^>]*>/i;

const item = $input.first().json;
const raw = (item.message && item.message.content) || '';
const kept = raw.split('\n').filter(l => !LEAK.test(l) && !PLACEHOLDER.test(l));
const clean = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();

return [{ json: { ...item, message: { ...(item.message || {}), content: clean }, leak_lines_removed: raw.split('\n').length - kept.length } }];
