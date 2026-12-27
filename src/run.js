import { spawn } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { git, changedFiles, isTest, pickBase } from './git.js';
import { langOf } from './mask.js';
import { mutantsFor, sample } from './mutate.js';

export function detectTest(root) {
  const has = (f) => existsSync(join(root, f));
  const read = (f) => (has(f) ? readFileSync(join(root, f), 'utf8') : '');
  if (has('package.json')) {
    let script;
    try { script = JSON.parse(read('package.json')).scripts?.test; } catch { /* handled below */ }
    if (script && !/no test specified/.test(script)) return has('pnpm-lock.yaml') ? 'pnpm test' : has('yarn.lock') ? 'yarn test' : has('bun.lock') || has('bun.lockb') ? 'bun run test' : 'npm test';
  }
  if (has('go.mod')) return 'go test ./...';
  if (has('Cargo.toml')) return 'cargo test';
  if (has('pytest.ini') || has('conftest.py') || /pytest/.test(read('pyproject.toml') + read('setup.cfg') + read('tox.ini') + read('requirements-dev.txt'))) return pythonBin(root) + ' -m pytest -q -x';
  if (has('tests') && readdirSync(join(root, 'tests')).some((f) => f.endsWith('.py'))) return pythonBin(root) + ' -m unittest discover -s tests';
  return null;
}
const pythonBin = (root) => ['.venv', 'venv'].map((d) => `${d}/bin/python`).find((p) => existsSync(join(root, p))) ?? 'python3';

const LINKED = new Set(['node_modules', '.venv', 'venv', 'vendor']);
/** A throwaway copy of the working tree. Dependencies are linked, everything else is copied. */
export function makeCopy(root) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sabotage-')));
  for (const f of new Set(git(root, ['ls-files', '-co', '--exclude-standard', '-z']).split('\0').filter(Boolean))) {
    let st;
    try { st = lstatSync(join(root, f)); } catch { continue; }
    if (st.isDirectory()) continue;
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    cpSync(join(root, f), join(dir, f), { verbatimSymlinks: true });
  }
  for (const d of git(root, ['ls-files', '-oi', '--exclude-standard', '--directory', '-z']).split('\0').filter(Boolean)) {
    const p = d.replace(/\/$/, '');
    if (!LINKED.has(p.split('/').pop()) || existsSync(join(dir, p))) continue;
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    symlinkSync(join(root, p), join(dir, p), 'dir');
  }
  return dir;
}

const live = new Set();
const kill = (p) => { try { process.platform === 'win32' ? p.kill('SIGKILL') : process.kill(-p.pid, 'SIGKILL'); } catch { /* already gone */ } };
export const killAll = () => live.forEach(kill);

export function runTests(cmd, cwd, timeoutMs) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    let out = '', timedOut = false;
    const env = { ...process.env, CI: '1', SABOTAGE: '1' };
    delete env.NODE_TEST_CONTEXT;
    const p = spawn(cmd, { cwd, shell: true, detached: process.platform !== 'win32', env, stdio: ['ignore', 'pipe', 'pipe'] });
    live.add(p);
    const keep = (d) => { out = (out + d).slice(-8000); };
    p.stdout.on('data', keep); p.stderr.on('data', keep);
    const timer = setTimeout(() => { timedOut = true; kill(p); }, timeoutMs);
    const done = (code) => { clearTimeout(timer); live.delete(p); resolve({ pass: code === 0 && !timedOut, timedOut, ms: Date.now() - t0, out }); };
    p.on('error', () => done(1)); p.on('close', done);
  });
}

export async function sabotage(root, opts = {}, say = () => {}) {
  const base = pickBase(root, opts.base);
  const files = changedFiles(root, base.ref).filter((f) => f.added.length && langOf(f.file) && !isTest(f.file) && !/\.d\.ts$|\.min\.js$|(^|\/)(dist|build|vendor|bench|benchmarks?|examples?)\/|(^|\/)[^/]+\.config\.[cm]?[jt]s$|(^|\/)setup\.py$/.test(f.file));
  const report = { base: base.label, test: null, baselineMs: 0, planned: 0, skipped: 0, caught: 0, survivors: [], unreached: [] };
  const all = files.flatMap((f) => mutantsFor(f.file, readFileSync(join(root, f.file), 'utf8'), f.added.map((a) => a.line)));
  if (!all.length) return report;
  report.test = opts.test || detectTest(root);
  if (!report.test) throw new Error('could not find a test command; pass one with --test "npm test"');

  const jobs = opts.inPlace ? 1 : Math.max(1, opts.jobs || 1);
  const dirs = [], dirty = new Map();
  const cleanup = () => { killAll(); for (const [p, s] of dirty) writeFileSync(p, s); dirty.clear(); if (!opts.inPlace) dirs.forEach((d) => rmSync(d, { recursive: true, force: true })); };
  const onSignal = () => { cleanup(); process.exit(130); };
  process.on('SIGINT', onSignal); process.on('SIGTERM', onSignal);
  const withFile = async (dir, file, content, fn) => {
    const p = join(dir, file), before = readFileSync(p, 'utf8');
    dirty.set(p, before); writeFileSync(p, content);
    try { return await fn(); } finally { writeFileSync(p, before); dirty.delete(p); }
  };
  try {
    dirs.push(opts.inPlace ? root : makeCopy(root));
    say(`Running your tests once, unchanged: ${report.test}`);
    const first = await runTests(report.test, dirs[0], (opts.timeout || 600) * 1000);
    report.baselineMs = first.ms;
    if (!first.pass) {
      const e = new Error(`your tests ${first.timedOut ? 'timed out' : 'fail'} before anything was broken${opts.inPlace ? '' : ' (in a clean copy of the repo; if they pass for you, try --in-place)'}`);
      e.detail = first.out.trim().split('\n').slice(-15).join('\n');
      throw e;
    }
    const limit = opts.timeout ? opts.timeout * 1000 : Math.max(10_000, first.ms * 3);

    // A file no test loads would produce nothing but survivors. Say that once instead.
    const reached = new Set();
    for (const file of new Set(all.map((m) => m.file))) {
      const broken = await withFile(dirs[0], file, ')]} sabotage: is this file loaded? {[(\n', () => runTests(report.test, dirs[0], limit));
      if (broken.pass) report.unreached.push(file); else reached.add(file);
    }
    const plan = sample(all.filter((m) => reached.has(m.file)), opts.max || 25);
    report.planned = plan.length;
    report.skipped = all.filter((m) => reached.has(m.file)).length - plan.length;
    while (dirs.length < Math.min(jobs, plan.length)) dirs.push(makeCopy(root));
    if (plan.length) say(`Breaking ${plan.length} thing${plan.length > 1 ? 's' : ''}, one at a time. About ${Math.max(1, Math.ceil((plan.length * first.ms) / dirs.length / 1000))}s.`);
    let at = 0;
    await Promise.all(dirs.map(async (dir) => {
      while (at < plan.length) {
        const m = plan[at++];
        const lines = readFileSync(join(dir, m.file), 'utf8').split('\n');
        lines[m.line - 1] = m.mutated;
        const r = await withFile(dir, m.file, lines.join('\n'), () => runTests(report.test, dir, limit));
        if (r.pass) report.survivors.push(m); else report.caught++;
        opts.onResult?.(r.pass);
      }
    }));
    report.survivors.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
    return report;
  } finally {
    process.off('SIGINT', onSignal); process.off('SIGTERM', onSignal);
    cleanup();
  }
}
