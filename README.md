# sabotage

With no configuration or external mutation engine, `sabotage` runs any test command against your latest changes and mutates operators in JavaScript, TypeScript, Python, Go, Rust, Java, Kotlin, C#, PHP and Ruby.

![Synthetic shipping example. Testing 101 misses the change from >= to >. Testing 100 catches it.](docs/demo.svg)

## Use it

From a Git project with a commit, changed code and passing tests, run this with Node.js 20+ and npm.

```sh
npx --yes https://github.com/mturacode/sabotage/archive/refs/heads/main.tar.gz --max 1
```

**A survivor is a test gap candidate, not an automatic bug.** An equivalent mutant produces the same observable behaviour.

JavaScript, TypeScript and Python also support condition flips, return value changes and call removal. The other seven languages get operator changes only. Windows and live Claude Code hooks are untested.

The first run includes the npm download. `--max 1` tries one mutation for a quick demo. Raise the limit for a wider check.

| CLI exit | Meaning |
| --- | --- |
| `0` | The baseline passed and tests caught every mutation tried, or there was nothing to mutate and the baseline was skipped. |
| `1` | A mutation survived or the tests never loaded a changed file. The check ran successfully and found a possible gap. This is not an npm error. |
| `2` | Invalid usage or input, a failing baseline, or another error prevented the check. |

<details>
<summary>Replay the 16-second demo and read both terminal reports</summary>

From a checkout of this repo, run `node examples/boundary-quickstart/demo.js`. It copies the [synthetic fixture](examples/boundary-quickstart/) into a temporary Git repo and runs the local CLI twice with `--max 1`. The second run adds one test.

```js
test("100 gets free shipping", () => assert.equal(freeShipping(100), true));
```

Both `>= 100` and `> 100` accept 101. Only the original accepts 100. Here is the recorded stdout with stage labels and exit codes.

```text
# Before · 101 only
  shipping.js:2  boundary
  - return total >= 100;
  + return total > 100;

Broke 1 thing. Your tests missed 1.
1 more possible break not tried. Raise the limit with --max.
# exit 1
# After · 101 and 100
Broke 1 thing. Your tests caught it.
1 more possible break not tried. Raise the limit with --max.
# exit 0
```

</details>

### More commands

Generate a prompt for a coding agent, compare against `main`, or choose a test command.

```sh
npx --yes https://github.com/mturacode/sabotage/archive/refs/heads/main.tar.gz --prompt
npx --yes https://github.com/mturacode/sabotage/archive/refs/heads/main.tar.gz --base main --max 60
npx --yes https://github.com/mturacode/sabotage/archive/refs/heads/main.tar.gz --test "pytest -q tests/unit"
```

By default, `sabotage` checks uncommitted changes first, then the branch diff, then the last commit. It detects package test scripts for npm, pnpm, yarn and Bun, plus pytest, unittest, Go and Cargo. Use `--test` for any other command.

| Option | |
| --- | --- |
| `--base <ref>` | compare with this ref |
| `--test <command>` | your test command |
| `--max <n>` | how many breaks to try, 25 by default, spread over the changed files |
| `--jobs <n>` | run in several copies at once. Leave it at 1 if tests share a port or a database |
| `--timeout <s>` | seconds allowed for each test run |
| `--in-place` | use your working tree instead of a copy |
| `--json`, `--prompt` | other output formats |

Put `sabotage-ignore` in a comment on a line, or on the line above it, to skip it.

## Make the agent close its own gaps

To try the Claude Code Stop hook, install the CLI globally and check that `sabotage` is on your PATH.

```sh
npm i -g https://github.com/mturacode/sabotage/archive/refs/heads/main.tar.gz
```

Add this entry to `.claude/settings.json`.

```json
{
  "hooks": {
    "Stop": [{ "hooks": [{ "type": "command", "command": "sabotage --hook --max 10", "timeout": 300 }] }]
  }
}
```

With sample hook input, a missed mutation produces instructions on stderr and exit `2`. A repeat with `stop_hook_active` exits `0`. Use a fast suite because the hook runs the baseline, checks each file and tries up to ten mutations.

## What it breaks

Examples include `>=` to `>`, `===` to `!==`, `&&` to `||`, `+` to `-` and `true` to `false`. The built-in rules look for spaced operators and skip common sources of noise such as strings, comments, imports, logging and constant arithmetic.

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
- If your tests include a type check or a build, a break that fails to compile counts as caught. A file that is compiled but never tested then looks loaded.
- In a monorepo, linked packages may point back at your original files, so breaks in them can look missed. Use `--in-place` there.
- Tests that need ignored files such as `.env` or a build folder will fail in the copy. Use `--in-place`.
- Stopping it with Ctrl+C restores files in `--in-place` mode. A power cut would not, so commit first.

## Other tools

`sabotage` uses its own mutation rules. It runs your test command directly and requires no Stryker setup.

## Development

```sh
npm test
```

To refresh [the animation](docs/demo.svg), run `node examples/boundary-quickstart/demo.js --record`. This uses the public `main` tarball via npx and prints the transcript for the README.

MIT
