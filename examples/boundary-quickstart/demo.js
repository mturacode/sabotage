import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const url = 'https://github.com/mturacode/sabotage/archive/refs/heads/main.tar.gz';
const record = process.argv[2] === '--record';
const spec = record ? url : process.argv[2];
const cli = fileURLToPath(new URL('../../bin/sabotage.js', import.meta.url));
const edge = 'test("100 gets free shipping", () => assert.equal(freeShipping(100), true));';
const cwd = mkdtempSync(join(tmpdir(), 'shipping-'));

function run(label, expected) {
  const [cmd, ...args] = spec ? ['npx', '--yes', spec] : [process.execPath, cli];
  const { status, stdout, stderr, error } = spawnSync(cmd, [...args, '--max', '1'], { cwd, encoding: 'utf8' });
  if (error) throw error;
  assert.equal(status, expected, stderr + stdout);
  console.log(`# ${label}\n${stdout}# exit ${status}`);
  return { label, stdout, status };
}

try {
  // A standalone Git root keeps the example out of the host project's diff and test suite.
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd });
  execFileSync('git', ['-c', 'user.name=Demo', '-c', 'user.email=demo@example.invalid',
    'commit', '--allow-empty', '-qm', 'Start shipping example'], { cwd });
  for (const file of ['package.json', 'shipping.js', 'shipping.test.js']) {
    copyFileSync(new URL(file, import.meta.url), join(cwd, file));
  }
  const before = run('Before · 101 only', 1);
  assert.match(before.stdout, /- return total >= 100;\n  \+ return total > 100;/);
  assert.match(before.stdout, /tests missed 1\./);
  appendFileSync(join(cwd, 'shipping.test.js'), edge + '\n');
  const after = run('After · 101 and 100', 0);
  assert.match(after.stdout, /tests caught it\./);
  if (record) writeFileSync(new URL('../../docs/demo.svg', import.meta.url), svg(before, after));
} finally {
  rmSync(cwd, { recursive: true, force: true });
}

function svg(before, after) {
  const escape = s => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  function frame({ label, stdout, status }) {
    const accent = status ? '#ffca78' : '#67e8b8';
    const lines = stdout.trimEnd().split('\n');
    const rows = lines.map((line, i) => {
      const color = line.startsWith('  -') ? '#ff9898' : line.startsWith('  +') ? '#67e8b8'
        : line.startsWith('Broke') ? accent : '#b9c8e0';
      return `    <text x="24" y="${218 - (lines.length - i - 1) * 23}" fill="${color}">${escape(line)}</text>`;
    });
    return `  <g class="${status ? 'before' : 'after'}">
    <text x="24" y="31" fill="${accent}" font-weight="bold">${label}</text>
    <text x="794" y="31" fill="${accent}" text-anchor="end">exit ${status}</text>
${status ? '' : `    <text x="24" y="129" fill="#67e8b8">+ ${edge}</text>\n`}${rows.join('\n')}
  </g>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 820 242" width="820" role="img"
  font-family="ui-monospace, Menlo, Consolas, monospace" font-size="16" xml:space="preserve">
  <title>Synthetic fixture · Free shipping at 100</title>
  <style>
    .after { opacity: 0 }
    @media (prefers-reduced-motion: no-preference) {
      @keyframes show { 0%, 49.99% { opacity: 1 } 50%, 100% { opacity: 0 } }
      .before { animation: show 16s infinite }
      .after { animation: show 16s -8s infinite }
    }
  </style>
  <rect width="820" height="242" rx="12" fill="#101726"/>
  <path d="M0 49H820" stroke="#34415b"/>
  <text x="460" y="31" fill="#b9c8e0" text-anchor="middle">Synthetic fixture · shipping.js</text>
  <text x="24" y="78" fill="#edf3ff" font-size="14">$ npx --yes ${url} --max 1</text>
${frame(before)}
${frame(after)}
</svg>\n`;
}
