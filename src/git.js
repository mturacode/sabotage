import { execFileSync } from 'node:child_process';
import { readFileSync, lstatSync } from 'node:fs';
import { join } from 'node:path';

export function git(cwd, args, { allowFail = false } = {}) {
  try {
    return execFileSync('git', ['-c', 'core.quotepath=off', ...args], { cwd, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    if (allowFail) return null;
    throw new Error(`git ${args[0]} failed: ${String(e.stderr || e.message).trim()}`);
  }
}

export function repoRoot(cwd) {
  const out = git(cwd, ['rev-parse', '--show-toplevel'], { allowFail: true });
  if (!out) throw new Error('not inside a git repository');
  return out.trim();
}

const ok = (root, ref) => git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { allowFail: true })?.trim();

/** Uncommitted work first, then the branch against its default branch, then the last commit. */
export function pickBase(root, explicit) {
  if (explicit) {
    if (explicit.startsWith('-') || !ok(root, explicit)) throw new Error(`unknown base "${explicit}"`);
    return { ref: git(root, ['merge-base', explicit, 'HEAD'], { allowFail: true })?.trim() || explicit, label: explicit };
  }
  const head = ok(root, 'HEAD');
  if (!head) throw new Error('this repository has no commits yet');
  if (git(root, ['status', '--porcelain']).trim()) return { ref: 'HEAD', label: 'uncommitted changes' };
  for (const b of ['origin/HEAD', 'origin/main', 'origin/master', 'main', 'master']) {
    if (!ok(root, b)) continue;
    const mb = git(root, ['merge-base', b, 'HEAD'], { allowFail: true })?.trim();
    if (mb && mb !== head) return { ref: mb, label: `this branch vs ${b}` };
  }
  if (ok(root, 'HEAD~1')) return { ref: 'HEAD~1', label: 'the last commit' };
  throw new Error('nothing to compare: the repository has a single commit and no changes');
}

/** Parses `git diff -U0` into { file, added: [{ line, text }], removed: [text], hunks }. */
export function parseDiff(text) {
  const files = [];
  let f = null, n = 0, inHunk = false, h = null;
  for (const l of text.split('\n')) {
    if (l.startsWith('diff --git ')) { f = null; inHunk = false; continue; }
    if (!inHunk && l.startsWith('+++ ')) {
      const p = l.slice(4).replace(/\t$/, '');
      f = p === '/dev/null' ? null : { file: p.replace(/^b\//, ''), added: [], removed: [], hunks: [] };
      if (f) files.push(f);
      continue;
    }
    const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (m) { inHunk = true; n = +m[1]; h = { added: [], removed: [] }; f?.hunks.push(h); continue; }
    if (!inHunk || !f) continue;
    if (l[0] === '+') { const a = { line: n++, text: l.slice(1) }; f.added.push(a); h.added.push(a); }
    else if (l[0] === '-') { f.removed.push(l.slice(1)); h.removed.push(l.slice(1)); }
  }
  return files;
}

export function changedFiles(root, base) {
  const files = parseDiff(git(root, ['diff', '-U0', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/', base, '--']));
  for (const file of git(root, ['ls-files', '-o', '--exclude-standard', '-z']).split('\0').filter(Boolean)) {
    try {
      const st = lstatSync(join(root, file));
      if (!st.isFile() || st.size > 1 << 20) continue;
      const text = readFileSync(join(root, file), 'utf8');
      if (text.includes('\0')) continue;
      const added = text.replace(/\n$/, '').split('\n').map((t, i) => ({ line: i + 1, text: t }));
      files.push({ file, added, removed: [], hunks: [{ added, removed: [] }] });
    } catch { /* vanished while we looked */ }
  }
  return files;
}

export const isTest = (f) => /(^|\/)(tests?|__tests__|spec|e2e|fixtures?|__mocks__)\//.test(f) || /[._-](test|spec)\.[^/]+$/.test(f) || /(^|\/)(test_[^/]+|conftest)\.py$/.test(f);
