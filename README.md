# Repo Lens

Repo Lens turns a codebase into a local website that shows you where to look first. It runs your tests and a set of analyzers, then links every number to the source line behind it. Your coding agent can add a written review on top, and each claim in it has to cite code.

It is a skill for Claude Code, Codex, Gemini CLI, OpenCode and GitHub Copilot. It also runs by hand.

![The Overview page of a Repo Lens audit of its own source: files that rank high, peak complexity, coverage and the share of agent-written code](images/overview.webp)

## Install

You need Git, npm and Node 22.18 or later.

```bash
git clone https://github.com/jah2488/repo-lens.git
cd repo-lens
```

```sh
./install.sh
./install.sh --check
```

The installer finds the agents on your machine and links this folder into their skill folders. It never replaces something it did not put there.

| Option | What it does |
|---|---|
| `--claude` | Installs into `~/.claude/skills`, for Claude Code |
| `--agents` | Installs into `~/.agents/skills`, for Codex, Gemini CLI, OpenCode and Copilot |
| `--all` | Both |
| `--copy` | Copies the files instead of linking them. Try this if your agent does not see the skill |
| `--check` | Shows what is installed and changes nothing |
| `--uninstall` | Removes what the installer added |

## Your first audit

Open a project you trust in your agent and ask for an audit:

- **Claude Code, Copilot:** `/repo-lens`
- **Codex:** `$repo-lens`
- **OpenCode:** `@repo-lens`
- **Gemini CLI:** "Use Repo Lens to audit this project"

The agent reads the project's instructions, picks the test commands, runs the audit, reviews what it found and gives you a link.

To try it without an agent, audit this clone:

```sh
work=$(mktemp -d)
node -e 'console.log(JSON.stringify({name:"Repo Lens",root:process.cwd(),output:process.argv[1],source:["scripts/*.mts","assets/*.ts"],tests:["tests/*.test.mts"],scope:"Toolkit source",limitations:[],commands:[],sampleSeed:"first",churnDays:90}))' "$work/report" > "$work/config.json"
node scripts/audit.mts run "$work/config.json"
echo "$work/report/index.html"
```

Open the path it prints in a browser.

## Reading a report

Every file gets one status:

| Status | Meaning |
|---|---|
| Investigate | One of the five files that rank high on the most signals. Start here |
| Watch | In the top tenth of this repository on at least one signal |
| Good | Measured, and nothing ranks high |
| Unmeasured | No reading. This is never shown as zero |
| Not ranked | Tests and supporting files |

The ranking compares files within one repository. A high rank is a reason to read the file. It is not proof of a problem.

**Hotspots** shows every file at once. Wider means more complex.

![The Hotspots page: a grid of files, sized by complexity and colored by status](images/hotspots.webp)

**Each file has its own page** with its source, its measurements and what adds to its score.

![A file page: source on the left, complexity and what adds to it on the right](images/file.webp)

**Architecture** shows which files depend on each other, which functions reach outside, and which classes hold parts that share nothing.

![Part of the Architecture page: for each file, how much of its code changes something](images/architecture.webp)

The other pages:

| Page | What it shows |
|---|---|
| Tour | A guided reading order, written by your agent |
| Changes | What is different since the last audit |
| Map | Services, request flows and data model, each with its source |
| Understanding | Which files a person has read, and how much of each an agent wrote |
| Files | Every file, as a tree, a table or a grid |
| Coverage, Test samples | Lines the tests run, and a sample of tests to judge |
| Principles, Patterns | Concerns your agent found, with evidence |
| Dead code, Dependencies | Code nothing uses, and packages that do not match the imports |
| Conventions | Rules your team agreed on, and the places that break them |
| Fixes | Earlier findings, measured again on every audit |
| Evidence | What ran, what failed and what was left out |

There is a dark theme too: [see it here](images/dark.webp).

## Adding coverage and your own checks

An audit is described by a small JSON file. Your agent writes it for you, or you can. Only the commands listed in it run:

```json
{
  "name": "Example",
  "root": "/absolute/path/to/project",
  "output": "/absolute/path/to/a/new/folder",
  "source": ["src/**/*.ts"],
  "tests": ["test/**/*.test.ts"],
  "scope": "Application source",
  "limitations": [],
  "commands": [
    {"id": "tests", "argv": ["npm", "run", "coverage"], "artifacts": ["coverage/lcov.info"]}
  ],
  "coverage": {"format": "lcov", "path": "coverage/lcov.info", "run": "tests"},
  "sampleSeed": "first",
  "churnDays": 90
}
```

It reads coverage from LCOV, Istanbul and SimpleCov, and results of other linters as SARIF. See [all settings](references/running.md), [limits for CI](references/gate.md) and [audits of past commits](references/history.md).

## What it measures, and what it cannot tell

Most measurements come from `bflog`, a fast analyzer that ships with Repo Lens as a program and as [source](bflog/README.md).

| Measurement | Well tested | Tested less |
|---|---|---|
| Complexity, repeated code | Ruby, JavaScript, TypeScript, Python, Go, Rust, Swift, C | Java, Kotlin, Scala, PHP, C#, Dart, C++, Blood |
| Unused code | Ruby, JavaScript, TypeScript | All the others above |
| Architecture | Ruby, JavaScript, TypeScript | |
| Calls that cannot work, request values nobody checks | Ruby | |

The programs run on Macs with Apple Silicon and on x86-64 Linux with glibc 2.34 or later. Anywhere else, those readings stay unmeasured until you build `bflog` yourself. The installer has not been tried on Windows.

- **The numbers do not predict bugs.** They describe structure and history, to help you choose what to read.
- **Agent-written code** is counted from commit authors and `Co-Authored-By` lines. Code without such a mark counts as unknown.
- **Other languages** still get history and authorship.

This is Repo Lens on the source of `bflog`, which is written in [Blood](https://github.com/anomalyco/blood):

![The Overview page of an audit of the bflog source](images/bflog.webp)

## What runs, and what leaves your machine

- **Installing** downloads the npm packages pinned in `package-lock.json`. Their install scripts are turned off.
- **Auditing** runs Git, the analyzers and the commands in your JSON file. Test commands can change files or reach services, so read them first.
- **Nothing is uploaded.** Repo Lens has no telemetry. The report is a folder on your disk.
- **Reports contain your source code,** test output and local paths. Treat them like the code itself.
- **Your agent** may send code and output to its own provider, as it does with any other task.

## Updating and removing

Run `git pull` in the clone, then run the installer again with the same options:

```sh
./install.sh
```

To remove it:

```sh
./install.sh --uninstall
```

## If something goes wrong

- **The agent does not see the skill.** Restart it. If that does not help, install with `--copy`.
- **"Existing folder at …"** Another version is installed there. Move it away and run the installer again.
- **Complexity is unmeasured.** Run `./install.sh --check`. It says whether `bflog` can run here.
- **Changed files have no authorship.** Your Git cannot blame uncommitted text. Use a newer Git, or commit first.

## Working on Repo Lens

```sh
npm ci --ignore-scripts
npm run typecheck
npm run build
```

`npm test` runs the suite. A few tests open a browser and need `npx playwright install chromium` once.

## Licence

[MIT](LICENSE). [Licences of the packages and of Blood](THIRD_PARTY.md).
