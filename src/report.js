const paint = (on) => (n, s) => (on ? `\x1b[${n}m${s}\x1b[0m` : s);
const s = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

export function human(r, color = false) {
  const c = paint(color), out = [];
  for (const m of r.survivors) out.push(`  ${c(33, `${m.file}:${m.line}`)}  ${m.kind}`, c(31, `  - ${m.original.trim()}`), c(32, `  + ${m.mutated.trim()}`), '');
  for (const f of r.unreached) out.push(`  ${c(33, f)}  no test loads this file`, '');
  if (!r.planned && !r.unreached.length) return `Nothing to break in ${r.base}.`;
  if (r.planned) out.push(c(1, r.survivors.length ? `Broke ${s(r.planned, 'thing')}. Your tests missed ${r.survivors.length}.` : `Broke ${s(r.planned, 'thing')}. Your tests caught ${r.planned === 1 ? 'it' : 'all of them'}.`));
  if (r.skipped) out.push(`${s(r.skipped, 'more possible break')} not tried. Raise the limit with --max.`);
  return out.join('\n');
}

/** Plain instructions for a coding agent. */
export function prompt(r) {
  if (!r.survivors.length && !r.unreached.length) return '';
  const out = ['sabotage broke the code you changed and the test suite still passed. These behaviours are untested:', ''];
  r.survivors.forEach((m, i) => out.push(`${i + 1}. ${m.file}:${m.line} (${m.kind})`, `   code:              ${m.original.trim()}`, `   also passes tests: ${m.mutated.trim()}`));
  r.unreached.forEach((f) => out.push(`- ${f} is not loaded by any test.`));
  out.push('', 'For each one, add or strengthen a test that fails with the second version and passes with the current code.', 'Do not change the source to make this go away. If a change makes no observable difference, say so instead of writing a hollow test.', `Then run the tests: ${r.test}`);
  return out.join('\n');
}
