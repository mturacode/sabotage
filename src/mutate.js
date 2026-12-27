import { mask, langOf } from './mask.js';

// Only swaps that change behaviour in a way a test can see. Earlier entries win when a line has many.
const SWAPS = [
  [/(?<= )<=(?= )/g, '<', 'boundary'], [/(?<= )>=(?= )/g, '>', 'boundary'],
  [/(?<= )<(?= )/g, '<=', 'boundary'], [/(?<= )>(?= )/g, '>=', 'boundary'],
  [/(?<= )===(?= )/g, '!==', 'comparison'], [/(?<= )!==(?= )/g, '===', 'comparison'],
  [/(?<= )==(?= )/g, '!=', 'comparison'], [/(?<= )!=(?= )/g, '==', 'comparison'],
  [/(?<= )&&(?= )/g, '||', 'logic'], [/(?<= )\|\|(?= )/g, '&&', 'logic'],
  [/(?<= )\+(?= )/g, '-', 'arithmetic'], [/(?<= )-(?= )/g, '+', 'arithmetic'],
  [/(?<= )\*(?= )/g, '/', 'arithmetic'], [/(?<= )(?:\+=)(?= )/g, '-=', 'arithmetic'], [/(?<= )(?:-=)(?= )/g, '+=', 'arithmetic'],
  [/\btrue\b/g, 'false', 'flag'], [/\bfalse\b/g, 'true', 'flag'],
];
const PY = [[/\band\b/g, 'or', 'logic'], [/\bor\b/g, 'and', 'logic'], [/\bTrue\b/g, 'False', 'flag'], [/\bFalse\b/g, 'True', 'flag']];

// Lines where a surviving change tells you nothing useful.
const NOISE = /^\s*(import\b|from\b.*\bimport\b|export\s+(\*|\{)|(export\s+)?(type|interface|declare)\b|package\b|use\b|@\w|console\.|(log|logger|logging)\.|print(ln!?|f)?\(|fmt\.Print|debug|(this\.)?process\.std(out|err)\.write)/;
const CONSTANT_MATH = /^[\d_.]+$/;
const GENERIC = /\b(function|class|extends|implements|fn|impl|struct)\b[^=]*<|:\s*\w+<|\btemplate\b/;
const balanced = (s) => { let d = 0; for (const c of s) { if ('([{'.includes(c)) d++; if (')]}'.includes(c) && --d < 0) return false; } return d === 0; };

export function mutantsFor(file, source, lines, perLine = 2) {
  const lang = langOf(file);
  if (!lang) return [];
  const raw = source.split('\n'), clean = mask(source, lang).split('\n'), out = [];
  for (const n of [...lines].sort((a, b) => a - b)) {
    const text = raw[n - 1], m = clean[n - 1];
    if (!m?.trim() || NOISE.test(m) || /sabotage-ignore/.test(text) || /sabotage-ignore/.test(raw[n - 2] ?? '')) continue;
    const found = [];
    const add = (mutated, kind) => { if (mutated !== text && !found.some((x) => x.mutated === mutated)) found.push({ file, line: n, original: text, mutated, kind }); };
    for (const [re, to, kind] of lang === 'py' ? [...SWAPS, ...PY] : SWAPS) {
      if (kind === 'boundary' && (GENERIC.test(m) || /\bfor\s*\(|\bwhile\s*\([^&|]*\.length\s*\)/.test(m))) continue;
      for (const hit of m.matchAll(re)) {
        // 64 * 1024 is a size someone picked, not logic a test should pin down
        if (kind === 'arithmetic' && CONSTANT_MATH.test(m.slice(hit.index + hit[0].length).trim().split(/[\s;,)]/)[0]) && CONSTANT_MATH.test(m.slice(0, hit.index).trim().split(/[\s(]/).pop())) continue;
        add(text.slice(0, hit.index) + to + text.slice(hit.index + hit[0].length), kind);
      }
    }
    if (lang === 'js' || lang === 'py') {
      const none = lang === 'py' ? 'None' : 'null';
      const ret = /^(\s*(?:if\s*\(.*\)\s*)?return )/.exec(m);
      if (ret) {
        const at = ret[1].length, semi = m.trimEnd().endsWith(';') ? ';' : '';
        const body = m.slice(at).trimEnd(), value = text.slice(at).trim();
        const next = (clean[n] ?? '').trim();
        const continues = /[{([,+&|?:=]$/.test(body) || (lang === 'js' && /^(\.|\?|:|&&|\|\||[+*/-] )/.test(next));
        const openString = (value.split('`').length - 1) % 2 || /^\w?("""|''')/.test(value);
        if (balanced(body) && !continues && !openString && !/^(null|None|undefined|void 0)?;?$/.test(value)) add(text.slice(0, at) + none + semi, 'return value');
      }
      const cond = lang === 'py' ? /^(\s*(?:el)?if\s+)(.+)(:\s*)$/.exec(m) : /^(\s*(?:\}\s*else\s+)?if\s*\()(.+)(\)\s*\{\s*)$/.exec(m);
      if (cond && balanced(cond[2])) {
        const a = cond[1].length, b = a + cond[2].length;
        add(text.slice(0, a) + (lang === 'py' ? `not (${text.slice(a, b)})` : `!(${text.slice(a, b)})`) + text.slice(b), 'condition');
      }
      const call = /^(\s*)(?:await\s+)?[\w$.]+\(.*\)(;?)\s*$/.exec(m);
      if (call && balanced(m) && (call[2] || lang === 'py') && !/^\s*(super|return|throw|raise|describe|it|test)\b|\.(close|end|unref|destroy)\(\)/.test(m))
        add(call[1] + (lang === 'py' ? 'pass' : ';'), 'removed call');
    }
    out.push(...found.slice(0, perLine));
  }
  return out;
}

/** Spreads a limited budget over files, then over the lines of each file. */
export function sample(mutants, max) {
  if (mutants.length <= max) return mutants;
  const by = new Map();
  for (const m of mutants) by.set(m.file, [...(by.get(m.file) ?? []), m]);
  const queues = [...by.values()].map((q) => {
    const seen = new Set(), first = [], rest = [];
    for (const m of q) (seen.has(m.line) ? rest : (seen.add(m.line), first)).push(m);
    return { q: [...first, ...rest], firsts: first.length };
  });
  const out = [];
  const quota = Math.ceil(max / queues.length);
  for (const { q, firsts } of queues) {
    const pool = q.slice(0, Math.max(firsts, quota)), k = Math.min(quota, pool.length);
    for (let i = 0; i < k; i++) out.push(pool[Math.floor((i * pool.length) / k)]);
  }
  const left = mutants.filter((m) => !out.includes(m));
  while (out.length < max && left.length) out.push(left.shift());
  return out.slice(0, max);
}
