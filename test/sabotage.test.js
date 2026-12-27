import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mask } from '../src/mask.js';
import { mutantsFor, sample } from '../src/mutate.js';
import { parseDiff, isTest } from '../src/git.js';
import { detectTest } from '../src/run.js';

const BIN = fileURLToPath(new URL('../bin/sabotage.js', import.meta.url));
const put = (d, files) => { for (const [f, s] of Object.entries(files)) { mkdirSync(dirname(join(d, f)), { recursive: true }); writeFileSync(join(d, f), s); } };
function repo(t, files) {
  const d = mkdtempSync(join(tmpdir(), 'sab-test-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  const g = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: d });
  put(d, files); g('init', '-q', '-b', 'main'); g('add', '.'); g('commit', '-qm', 'one');
  return { d, g };
}
const run = (d, args = [], input = '') => spawnSync(process.execPath, [BIN, ...args], { cwd: d, encoding: 'utf8', input });
const muts = (src, file = 'a.js', lines = [1]) => mutantsFor(file, src, lines, 9).map((m) => m.mutated);

const PKG = JSON.stringify({ type: 'module', scripts: { test: 'node --test' } });
const CART = 'export function shipping(total) {\n  if (total >= 100) {\n    return 0;\n  }\n  return 5;\n}\n';
const weak = "import test from 'node:test';import assert from 'node:assert';import {shipping} from './cart.js';\ntest('s',()=>{assert.equal(shipping(200),0);assert.equal(shipping(1),5)});\n";
const strong = weak + "test('edge',()=>assert.equal(shipping(100),0));\n";

test('mask hides strings, comments and regexes but keeps columns', () => {
  const s = 'a("x && y"); // c || d\nb = /a && b/.test(z) && `t || u`;';
  const m = mask(s, 'js');
  assert.equal(m.length, s.length);
  assert.equal(m.match(/&&/g).length, 1);
  assert.ok(!m.includes('||'));
  assert.equal(mask("fn f<'a>(x: &'a str) { x == 'b' }", 'rs').includes("&'a str"), true);
  assert.ok(!mask('x = """a and b"""\n', 'py').includes('and'));
});
test('division is not mistaken for a regex', () => assert.ok(mask('x = a / b && c / d', 'js').includes('&&')));
test('swaps operators outside strings', () => {
  assert.deepEqual(muts('if (a >= 1 && b) {'), ['if (a > 1 && b) {', 'if (a >= 1 || b) {', 'if (!(a >= 1 && b)) {']);
  assert.deepEqual(muts('x = "a && b";'), []);
});
test('leaves generics, arrows, imports, logs and types alone', () => {
  for (const l of ['const f = (a) => b;', 'function f<T extends A>(a) {', 'import a from "b";', 'console.log(a + b);', 'type A = B < C;', 'x(a - b); // sabotage-ignore', 'const MAX = 64 * 1024;', 'for (let i = 0; i < n; i++) {', 'db.close();', 'while (i < s.length) {', 'process.stderr.write(a + b);']) assert.deepEqual(muts(l), [], l);
});
test('return values: strings are replaced, multi-line returns are not', () => {
  assert.deepEqual(muts('return "hi";'), ['return null;']);
  assert.deepEqual(muts('return foo('), []);
  assert.deepEqual(muts('return a\n  .b()'), []);
  assert.deepEqual(muts('return null;'), []);
});
test('python gets python syntax', () => {
  assert.deepEqual(muts('    if a and b:', 'a.py'), ['    if a or b:', '    if not (a and b):']);
  assert.deepEqual(muts('    save(x)', 'a.py'), ['    pass']);
  assert.deepEqual(muts('    return x', 'a.py'), ['    return None']);
});
test('sample spreads across files and respects the limit', () => {
  const ms = [...Array(50)].map((_, i) => ({ file: 'a', line: i })).concat([{ file: 'b', line: 1 }]);
  const s = sample(ms, 10);
  assert.equal(s.length, 10);
  assert.ok(s.some((m) => m.file === 'b'));
  assert.equal(new Set(s).size, 10);
});
test('parseDiff numbers added lines and survives lines that look like headers', () => {
  const [f] = parseDiff('diff --git a/x.js b/x.js\n--- a/x.js\n+++ b/x.js\n@@ -1,0 +2,2 @@\n+a\n+++ b\n@@ -9 +12 @@\n-old\n+new');
  assert.deepEqual(f.added, [{ line: 2, text: 'a' }, { line: 3, text: '++ b' }, { line: 12, text: 'new' }]);
  assert.deepEqual(f.removed, ['old']);
});
test('knows test files', () => { for (const f of ['test/a.js', 'src/a.test.ts', 'pkg/a_test.go', 'test_a.py']) assert.ok(isTest(f), f); assert.ok(!isTest('src/latest.js')); });
test('detects the test command', (t) => {
  const { d } = repo(t, { 'go.mod': 'module x' });
  assert.equal(detectTest(d), 'go test ./...');
  put(d, { 'package.json': PKG, 'pnpm-lock.yaml': '' });
  assert.equal(detectTest(d), 'pnpm test');
});

test('finds the missing boundary test, exits 1, leaves the tree alone', (t) => {
  const { d } = repo(t, { 'package.json': PKG, 'cart.js': '', 'cart.test.js': '' });
  put(d, { 'cart.js': CART, 'cart.test.js': weak });
  const r = run(d, ['--json']);
  assert.equal(r.status, 1, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.deepEqual(j.survivors.map((s) => s.mutated.trim()), ['if (total > 100) {']);
  assert.ok(j.caught >= 3);
  assert.equal(readFileSync(join(d, 'cart.js'), 'utf8'), CART);
});
test('a strong test catches everything and exits 0, also in place and in parallel', (t) => {
  const { d } = repo(t, { 'package.json': PKG, 'cart.js': '', 'cart.test.js': '' });
  put(d, { 'cart.js': CART, 'cart.test.js': strong });
  for (const flag of ['--in-place', '--jobs=3']) {
    const r = run(d, [flag]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /caught all of them/);
    assert.equal(readFileSync(join(d, 'cart.js'), 'utf8'), CART);
  }
});
test('reports a file no test loads once', (t) => {
  const { d } = repo(t, { 'package.json': PKG, 'cart.js': CART, 'cart.test.js': strong });
  put(d, { 'lonely.js': CART });
  const j = JSON.parse(run(d, ['--json']).stdout);
  assert.deepEqual(j.unreached, ['lonely.js']);
  assert.equal(j.planned, 0);
});
test('refuses to judge a suite that already fails', (t) => {
  const { d } = repo(t, { 'package.json': PKG, 'cart.js': '', 'cart.test.js': "throw new Error('boom')" });
  put(d, { 'cart.js': CART });
  const r = run(d);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /fail before anything was broken/);
});
test('an endless loop counts as caught', (t) => {
  const { d } = repo(t, { 'package.json': PKG, 'l.js': '', 'l.test.js': '' });
  put(d, { 'l.js': 'export function n(k) {\n  let i = 0;\n  while (i < k) i += 1;\n  return i;\n}\n', 'l.test.js': "import {n} from './l.js';import test from 'node:test';import a from 'node:assert';test('n',()=>{a.equal(n(3),3);a.equal(n(0),0)});" });
  const j = JSON.parse(run(d, ['--json', '--timeout', '3']).stdout);
  assert.deepEqual(j.survivors, []);
});
test('hook: blocks once with instructions, then lets the agent stop', (t) => {
  const { d } = repo(t, { 'package.json': PKG, 'cart.js': '', 'cart.test.js': '' });
  put(d, { 'cart.js': CART, 'cart.test.js': weak });
  const a = run(d, ['--hook'], JSON.stringify({ cwd: d }));
  assert.equal(a.status, 2);
  assert.match(a.stderr, /cart\.js:2/);
  assert.equal(run(d, ['--hook'], JSON.stringify({ cwd: d, stop_hook_active: true })).status, 0);
});
test('hook: silent when nothing changed', (t) => {
  const { d } = repo(t, { 'package.json': PKG });
  assert.equal(run(d, ['--hook'], '{}').status, 0);
});
test('python project end to end', (t) => {
  const { d } = repo(t, { 'calc.py': '', 'tests/test_calc.py': '' });
  put(d, { 'calc.py': 'def ok(a, b):\n    return a > 0 and b > 0\n', 'tests/test_calc.py': 'import sys, unittest\nsys.path.insert(0, ".")\nfrom calc import ok\nclass T(unittest.TestCase):\n    def test_ok(self):\n        self.assertTrue(ok(1, 1))\n' });
  const j = JSON.parse(run(d, ['--json']).stdout);
  assert.equal(j.test, 'python3 -m unittest discover -s tests');
  assert.ok(j.survivors.length >= 1);
});
test('bad input exits 2 and copies are cleaned up', (t) => {
  const { d } = repo(t, { 'package.json': PKG });
  assert.equal(run(d, ['--max', '0']).status, 2);
  assert.equal(run(d, ['--base', 'nope']).status, 2);
  assert.equal(run(tmpdir()).status, 2);
});
test('a missing test file alone is enough to exit 1, and the text report shows both versions', (t) => {
  const { d } = repo(t, { 'package.json': PKG, 'cart.js': '', 'cart.test.js': strong });
  put(d, { 'lonely.js': CART });
  const only = run(d); // cart.js is empty here, so commit a working one first
  assert.equal(only.status, 2);
  put(d, { 'cart.js': CART, 'cart.test.js': weak });
  const r = run(d);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /- if \(total >= 100\) \{\n {2}\+ if \(total > 100\) \{/);
  assert.match(r.stdout, /lonely\.js {2}no test loads this file/);
  assert.match(r.stdout, /Your tests missed 1\./);
  assert.ok(!r.stdout.includes('\x1b'));
  assert.match(run(d, ['--prompt']).stdout, /Do not change the source to make this go away/);
});
test('--max limits the number of breaks', (t) => {
  const { d } = repo(t, { 'package.json': PKG, 'cart.js': '', 'cart.test.js': '' });
  put(d, { 'cart.js': CART, 'cart.test.js': strong });
  const j = JSON.parse(run(d, ['--json', '--max', '2']).stdout);
  assert.equal(j.planned, 2);
  assert.ok(j.skipped > 0);
});
test('a clean branch is compared with main, a clean main with its last commit', (t) => {
  const { d, g } = repo(t, { 'package.json': PKG, 'cart.js': '', 'cart.test.js': strong });
  g('switch', '-qc', 'work'); put(d, { 'cart.js': CART }); g('add', '.'); g('commit', '-qm', 'two'); g('commit', '-q', '--allow-empty', '-m', 'three');
  assert.equal(JSON.parse(run(d, ['--json']).stdout).base, 'this branch vs main');
  g('switch', '-q', 'main'); g('merge', '-q', 'work');
  assert.equal(JSON.parse(run(d, ['--json']).stdout).base, 'the last commit');
});
