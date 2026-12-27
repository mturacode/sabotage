#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { repoRoot } from '../src/git.js';
import { sabotage } from '../src/run.js';
import { human, prompt } from '../src/report.js';

const HELP = `sabotage: break the code you just changed and see if your tests notice

  sabotage [options]

  --base <ref>      compare with this ref (default: uncommitted changes, else this branch, else the last commit)
  --test <command>  test command (default: detected)
  --max <n>         how many breaks to try (default 25)
  --jobs <n>        run in n copies at once (default 1; tests that share a port or database need 1)
  --timeout <s>     seconds allowed per test run (default: 3x the normal run, at least 10)
  --in-place        mutate your working tree instead of a copy, restoring each file afterwards
  --prompt          print instructions you can hand to a coding agent
  --json            print the report as JSON
  --hook            run as a Claude Code Stop hook
  -h, --help        -v, --version

Exit codes: 0 every break was caught, 1 some were missed, 2 could not run.`;

const fail = (e) => { console.error(`sabotage: ${e.message}`); if (e.detail) console.error('\n' + e.detail); process.exit(2); };
let o;
try {
  o = parseArgs({ options: { base: { type: 'string' }, test: { type: 'string' }, max: { type: 'string' }, jobs: { type: 'string' }, timeout: { type: 'string' }, 'in-place': { type: 'boolean' }, prompt: { type: 'boolean' }, json: { type: 'boolean' }, hook: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } } }).values;
  for (const k of ['max', 'jobs', 'timeout']) if (o[k] !== undefined && !/^[1-9]\d*$/.test(o[k])) throw new Error(`--${k} needs a positive whole number`);
} catch (e) { fail(e); }
if (o.help) { console.log(HELP); process.exit(0); }
if (o.version) { console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version); process.exit(0); }

let cwd = process.cwd();
if (o.hook) {
  try {
    const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
    if (input.stop_hook_active) process.exit(0); // the agent already had its one nudge
    if (input.cwd) cwd = input.cwd;
  } catch { process.exit(0); }
}
const quiet = o.json || o.prompt || o.hook, tty = process.stderr.isTTY && !quiet;
try {
  const r = await sabotage(repoRoot(cwd), { base: o.hook ? o.base ?? 'HEAD' : o.base, test: o.test, max: +o.max || 0, jobs: +o.jobs || 0, timeout: +o.timeout || 0, inPlace: o['in-place'], onResult: tty ? (missed) => process.stderr.write(missed ? '\x1b[31m✗\x1b[0m' : '\x1b[32m·\x1b[0m') : undefined }, quiet ? () => {} : (m) => console.error(m));
  if (tty && r.planned) process.stderr.write('\n\n');
  const missed = r.survivors.length + r.unreached.length;
  if (o.hook) { if (missed) { console.error(prompt(r)); process.exit(2); } process.exit(0); }
  console.log(o.json ? JSON.stringify(r, null, 2) : o.prompt ? prompt(r) || human(r) : human(r, process.stdout.isTTY && !process.env.NO_COLOR));
  process.exitCode = missed ? 1 : 0;
} catch (e) {
  if (o.hook) { console.error(`sabotage: ${e.message}`); process.exit(1); } // never trap the agent on our own failure
  fail(e);
}
