// Safety net: strip any leaked internal rule/instruction line from the AI's
// message content so a prompt-template bug can never reach the user, regardless
// of what the LLM echoes. Passes every other field through unchanged.
const items = $input.all();
const RULE_RE = /^\s*(PRICE|NO-PLAY|NUMBERS|FORMAT) RULE:|Internal guidance|<one option from:/i;

return items.map(item => {
  const json = { ...item.json };
  try {
    const message = { ...(json.message || {}) };
    const content = message.content || '';
    message.content = content
      .split('\n')
      .filter(line => !RULE_RE.test(line))
      .join('\n');
    json.message = message;
  } catch (e) {}
  return { json };
});
