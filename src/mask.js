export const LANG = { js: 'js', mjs: 'js', cjs: 'js', jsx: 'js', ts: 'js', mts: 'js', cts: 'js', tsx: 'js', py: 'py', go: 'go', rs: 'rs', java: 'java', kt: 'java', cs: 'java', php: 'php', rb: 'rb' };
export const langOf = (f) => LANG[f.split('.').pop()];

/** Blanks strings, comments and regex literals. Same length, same newlines, so columns still line up. */
export function mask(src, lang) {
  const out = src.split('');
  const hash = lang === 'py' || lang === 'rb' || lang === 'php';
  const slash = lang !== 'py' && lang !== 'rb';
  const blank = (a, b) => { for (let k = a; k < b && k < out.length; k++) if (out[k] !== '\n') out[k] = ' '; };
  const until = (s, from) => { const e = src.indexOf(s, from); return e < 0 ? src.length : e + s.length; };
  let i = 0;
  while (i < src.length) {
    const c = src[i], two = src.slice(i, i + 2);
    let end = 0;
    if (slash && two === '//') { end = src.indexOf('\n', i); if (end < 0) end = src.length; }
    else if (slash && two === '/*') end = until('*/', i + 2);
    else if (hash && c === '#') { end = src.indexOf('\n', i); if (end < 0) end = src.length; }
    else if (lang === 'py' && (src.startsWith('"""', i) || src.startsWith("'''", i))) end = until(src.slice(i, i + 3), i + 3);
    else if (lang === 'go' && c === '`') end = until('`', i + 1);
    else if (lang === 'rs' && c === "'") { const m = /^'(\\.[^']*|[^\\'])'/.exec(src.slice(i, i + 14)); end = m ? i + m[0].length : 0; }
    else if (c === '"' || c === "'" || (c === '`' && lang === 'js')) {
      end = i + 1;
      while (end < src.length && src[end] !== c && (c === '`' || src[end] !== '\n')) end += src[end] === '\\' ? 2 : 1;
      end++;
    } else if (lang === 'js' && c === '/') {
      const before = src.slice(Math.max(0, i - 40), i).trimEnd();
      if (!before || /[(,=:[!&|?{};+]$|\b(return|typeof|case)$/.test(before)) {
        const m = /^\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/[a-z]*/.exec(src.slice(i, i + 500));
        if (m) end = i + m[0].length;
      }
    }
    if (end > i) { blank(i, end); i = end; } else i++;
  }
  return out.join('');
}
