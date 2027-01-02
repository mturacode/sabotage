import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

test('the boundary demo reproduces the README and both SVG frames offline', () => {
  const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
  const script = fileURLToPath(new URL('../examples/boundary-quickstart/demo.js', import.meta.url));
  const transcript = execFileSync(process.execPath, [script], { encoding: 'utf8' });
  const readme = read('../README.md');
  const svg = read('../docs/demo.svg');
  assert.ok(readme.includes(transcript));
  const [command] = readme.match(/^npx --yes https:.* --max 1$/m);
  assert.ok(svg.includes(command));
  for (const line of transcript.trimEnd().split('\n').filter(Boolean)) {
    const text = line.replace(/^# /, '').replaceAll('>', '&gt;');
    assert.ok(svg.includes('>' + text + '</text>'), line);
  }
});
