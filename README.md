<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/banner-dark.svg">
    <img src="docs/banner-light.svg" alt="sabotage: your tests pass, would they notice if the code broke?" width="100%">
  </picture>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/license-MIT-2b50d8?style=flat-square" alt="MIT license">
  <img src="https://img.shields.io/badge/dependencies-0-218a56?style=flat-square" alt="No dependencies">
  <img src="https://img.shields.io/badge/node-20%2B-2b50d8?style=flat-square" alt="Node 20 or newer">
  <img src="https://img.shields.io/badge/tests-any_command-2b50d8?style=flat-square" alt="Works with any test command">
</p>

<p align="center"><a href="#use-it">Use it</a> · <a href="#make-the-agent-close-its-own-gaps">For agents</a> · <a href="#what-it-breaks">What it breaks</a> · <a href="#how-it-works">How it works</a> · <a href="#limits">Limits</a></p>

Your agent says the tests pass. `sabotage` breaks the code it just changed, one small thing at a time, and shows you which breaks the tests never noticed.

<p align="center"><img src="docs/demo.svg" alt="sabotage changes >= to > in shipping.js and two passing tests do not notice"></p>

Someone who spends exactly 100 may or may not get free shipping, and no test would tell you.

No config and no dependencies. It looks only at what you changed: uncommitted work first, otherwise your branch, otherwise the last commit.

## Use it

Needs Node 20 or newer and git.

```sh
npx github:mturacode/sabotage                       # find the holes
npx github:mturacode/sabotage --prompt              # the same, written as instructions for a coding agent
npx github:mturacode/sabotage --base main --max 60
npx github:mturacode/sabotage --test "pytest -q tests/unit"
```

It finds `npm`, `pnpm`, `yarn` and `bun` test scripts, `pytest`, `unittest`, `go test` and `cargo test` by itself. Anything else works through `--test`.

| Option | |
| --- | --- |
| `--base <ref>` | compare with this ref |
| `--test <command>` | your test command |
| `--max <n>` | how many breaks to try, 25 by default, spread over the changed files |
| `--jobs <n>` | run in several copies at once. Leave it at 1 if tests share a port or a database |
| `--timeout <s>` | seconds allowed for each test run |
| `--in-place` | use your working tree instead of a copy |
| `--json`, `--prompt` | other output formats |

Exit code 0 means every break was caught, 1 means some were missed, 2 means it could not run.

Put `sabotage-ignore` in a comment on a line, or on the line above it, to skip it.

## Make the agent close its own gaps

As a Claude Code Stop hook, `sabotage` sends the agent back once with the list of missed breaks. Install it globally first (`npm i -g github:mturacode/sabotage`), then add this to `.claude/settings.json`:

```json
{
  "hooks": {
    "Stop": [{ "hooks": [{ "type": "command", "command": "sabotage --hook --max 10", "timeout": 300 }] }]
  }
}
```

It runs your tests up to a dozen times whenever there are uncommitted changes, so use it where the suite is fast. The hook is tested with sample hook input; it has not been run in a live Claude Code session yet.

## What it breaks

`>=` becomes `>`, `===` becomes `!==`, `&&` becomes `||`, `+` becomes `-`, `true` becomes `false`. In JavaScript, TypeScript and Python it also flips conditions, replaces return values with nothing, and removes calls. Go, Rust, Java, Kotlin, C#, PHP and Ruby get the operator changes only.

It leaves alone strings, comments, imports, logging, loop bounds and sizes like `64 * 1024`. Those produce noise, not holes.

## How it works

```mermaid
flowchart LR
  A[Your change] --> B[Copy to a temp folder]
  B --> C{Tests pass<br/>unchanged?}
  C -- no --> X[Stop]
  C -- yes --> D[Break one thing]
  D --> E{Tests fail?}
  E -- yes --> F[Caught]
  E -- no --> G[Missed: shown to you]
  F --> D
  G --> D
```

1. Copies your files, uncommitted ones included, to a temporary folder. `node_modules`, `.venv` and `vendor` are linked, not copied. Your working tree is not touched.
2. Runs the tests once, unchanged. If they fail, it stops, because nothing after that would mean anything.
3. Fills each changed file with garbage and runs the tests. If they still pass, no test loads that file, and you get one line instead of twenty.
4. Makes one change, runs the tests, puts it back, and repeats.

## Tried on real code

Four of my own TypeScript projects, 20 breaks each: 11 of 80 went unnoticed. An early version reported 21, plus benchmark files; most of the extra ones were not worth a test, and removing that noise is where the rules above come from. Among the 11 are real holes, such as a line in an undo function that could be changed to read past the end of its list with every test still green. Some are boundaries you may decide not to care about.

Run on [popquiz](https://github.com/mturacode/popquiz), it pointed at a line that did turn out to be a bug: colour codes leaking into piped output.

## Limits

- It costs one full test run per break. With a suite that takes a minute, use `--test` to run a subset.
- A missed break is a question, not a verdict. Some changes make no visible difference.
- If your tests include a type check or a build, a break that fails to compile counts as caught. A file that is compiled but never tested then looks loaded.
- In a monorepo, linked packages may point back at your original files, so breaks in them can look missed. Use `--in-place` there.
- Tests that need ignored files such as `.env` or a build folder will fail in the copy. Use `--in-place`.
- Stopping it with Ctrl+C restores files in `--in-place` mode. A power cut would not, so commit first.
- Not tested on Windows.

## Other tools

The idea is mutation testing, and it is decades old. [Stryker](https://stryker-mutator.io) does it properly for JavaScript, C# and Scala, with far more kinds of change and real reports; use it when you want a score for a whole codebase. [Tautest](https://www.producthunt.com/p/tautest) puts a changed-lines workflow on top of Stryker. `sabotage` trades depth for having nothing to set up and working with any test command.

## Development

```sh
npm test
```

MIT
