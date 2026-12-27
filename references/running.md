# Running a local audit

Architecture runs `bflog-deps`, `bflog-purity`, `bflog-paths` and `bflog-cohesion` together for Ruby, JavaScript and TypeScript. Rerun the audit to refresh them. Live measurements and gates exclude them.

Requires Node 22.18+. Install the locked toolkit dependencies with `npm ci --ignore-scripts --no-audit --no-fund` in the skill directory. Build template changes with `npm run build`; run core checks with `node --test tests/core.test.mts tests/runner.test.mts tests/report.test.mts tests/metrics.test.mts tests/static.test.mts` and `npm run typecheck`. `tests/ui.test.mts` verifies the browser workflow; `tests/browser-check.mjs` contains the same checks for a browser connector when native launch is blocked.

The collector runs only the commands supplied in a local JSON config. Commands use argv arrays, with no shell interpolation. The execution environment contains PATH, HOME, TMPDIR, LANG, SYSTEMROOT, CI=1 and NO_COLOR=1. It deliberately excludes inherited database URLs and tokens. For necessary test environment values, use an explicit audited test wrapper and a disposable service. Never dump the environment into evidence.

```json
{
  "name": "Example",
  "root": "/absolute/project",
  "output": "/absolute/project/.agents/docs/repo-lens/2026-11-06T120000",
  "source": ["src/**/*.ts", "src/**/*.tsx"],
  "tests": ["test/**/*.test.ts", "test/e2e/**/*.spec.ts"],
  "support": ["test/e2e/helpers/**/*.ts", "package.json", "tsconfig.json", "playwright.config.ts"],
  "exclude": ["src/generated/**"],
  "entries": ["src/routes/**/*.ts"],
  "docs": ["README.md", "CLAUDE.md", "AGENTS.md", "docs/**/*.md"],
  "scope": "Application source; coverage from the unit/integration suite. Browser suite recorded separately.",
  "limitations": [],
  "commands": [
    {"id":"tests","argv":["npm","run","coverage"],"artifacts":["coverage/lcov.info"],"note":"Configured coverage producer.","timeoutSeconds":900},
    {"id":"typecheck","argv":["npm","run","typecheck"],"note":"Configured type checker."}
  ],
  "coverage": {"format":"lcov","path":"coverage/lcov.info","run":"tests"},
  "testInventory": ".agents/docs/repo-lens-tests.json",
  "review": ".agents/docs/repo-lens-review.json",
  "map": ".agents/docs/repo-lens-map.json",
  "tour": ".agents/docs/repo-lens-tour.json",
  "state": ".repo-lens",
  "sampleSeed": "periodic-review-v1",
  "churnDays": 90,
  "provenance": {"agents": [], "humans": [], "blame": true}
}
```

The optional `mutation` object takes `format: "stryker"`, a root-relative artifact `path`, and the producing command's `run` id. List that path in the command's `artifacts`. Collection requires the captured artifact from a passing run. See the [shortlist mutation recipe](test-strength.md).

The optional `provenance` settings extend literal identity patterns and control source-file blame. Human attribution requires an explicit human pattern. See [Git provenance](provenance.md).

Set `gate` before the audit to opt into project checks. See the [gate conditions and CI recipe](gate.md).

Paths in `root` and `output` are absolute. `source`, `tests`, `support`, and `exclude` use globs relative to root. Configured artifacts must be inside root and absent before execution; preserve old artifacts or direct the runner to a fresh destination. The toolkit creates their parent directories. Output directories must be fresh for `run`.

`map` names the agent-authored map file and `mapBase` an optional Git ref to compare against; see [Map](map.md). Both are part of the configuration identity, so set them before `run`. The map file itself is written after the run, like the review, and read by `collect`.

`tour` names the guided tour for this run. `state` names the persistent directory relative to the audited root and defaults to `.repo-lens`. Keep the directory outside the `source`, `tests` and `support` globs. Commit its `fixes.json` so `collect` can check the ledger against `HEAD` before recording observations. A ledger without a committed copy has unauthenticated history. The legacy `fixes` alias accepts a file path in place of `state` and will be removed after one release. See [Tour and tracked fixes](narrative.md).

Include unexecuted suites and their fixtures in the inventory. If a suite requires an unavailable disposable database or another unsafe prerequisite, omit its execution command and add a named limitation with the reason, required prerequisite, and reset-hook location. Its samples are source-reviewed only. Never substitute a successful placeholder command for a skipped suite.

Audits use `bflog` on PATH or the executable named by `"bflog"`. Missing installations leave checks unmeasured. Use `bflog-unused`, `bflog-calls` or `bflog-inputs` as a diagnostics gate run. Calls and inputs cover Ruby only. Audited untracked files join the scan. Skipped files get no zero. Findings in other files of the project are dropped and counted. Findings in files that do not exist leave totals incomplete. Invalid lines inside it invalidate the report from that tool.

For additional diagnostics, add `staticAnalysis: [{"run":"lint","format":"sarif","artifact":"lint.sarif"}]` and declare the fresh SARIF artifact in that command. Omit `artifact` to parse the captured stdout log as JSON. The `unused-exports` adapter accepts `{findings:[{class,symbol,evidence:"path:line"}]}`.

Declare the static adapter's `scope` as root-relative globs only after checking the producer scans those files, for example `"scope":["src/**/*.ts"]`. Successful scans establish per-file zero counts only inside that scope. An omitted scope retains diagnostics as partial observations. Missing analyzers produce unknown counts; partial observations stay visible and are excluded from complete-measurement rankings.

```sh
node "$SKILL_DIR/scripts/audit.mts" run CONFIG.json
node "$SKILL_DIR/scripts/audit.mts" collect CONFIG.json
node "$SKILL_DIR/scripts/audit.mts" serve CONFIG.json
```

To confirm a proposed convention, an engineer runs `node "$SKILL_DIR/scripts/audit.mts" confirm CONFIG.json RULE_ID --by "NAME"`, then collects again. The agent needs an engineer’s explicit instruction naming the rule before running this command. See [Conventions](conventions.md).

`collect` reuses captured runs, checks source/config identity and evidence hashes, rereads the agent review, and rebuilds the report. It never reruns tests. Config changes require a fresh run. `render REPORT.json` rebuilds presentation after verifying the report's local evidence bytes; missing or changed evidence rejects rendering. Use `collect` for audit delivery.

The optional `entries` globs add source entry points to those named by the root package manifest. The optional `docs` globs replace the four defaults shown above. Both settings use root-relative paths. Documentation may sit outside the audited inventory. See [Upkeep evidence](upkeep.md).

## Coverage adapters

SARIF imports require explicit file URIs or paths relative to the audit root. Resolve `uriBaseId` and artifact indices in the producer/export step; the adapter rejects those forms to prevent ambiguous source links.

- Node test runner: keep the configured include/exclude scope. Add an LCOV reporter and a TAP reporter with separate destinations; the LCOV reporter needs `--experimental-test-coverage`. Native Node coverage measures loaded source only. Inventory omitted source as unmeasured. If the repository ratchet consumes console text, preserve it as a separate captured gate.
- Vitest/Jest/c8/nyc: use their existing LCOV or Istanbul `coverage-final.json` output. Include all intended files in the producer's configuration; do not infer executable denominators for files absent from its output.
- Ruby SimpleCov: import `.resultset.json` with `format: "simplecov"`. Suites merge by maximum execution presence. Verify the configured filters and completion of every intended suite.
- Python/Rust/Swift/other: prefer the coverage tool's LCOV export. For unsupported formats, make a small tested adapter to one supported format or report the gap. Never map unrelated files by basename.

## Test inventory

Automatic extraction handles literal JS/TS `test` and `it` declarations and recognized imported aliases. It excludes explicit skip/todo parents and includes active nested subtests. Dynamic/generated names, other languages, custom fixture names, and conditional skips need an explicit inventory checked against source. Use the exported `extractTests(path, source, classification, additionalNames)` helper when appropriate; inspect fixture definitions before supplying aliases.

The optional inventory file is an array of `{id, name, type, path, line, endLine, classification}`. IDs are unique and stable for the test declaration; paths and physical newline-based line spans must resolve in the source inventory. `classification` explains the actual boundary and any uncertainty. Do not infer unit versus integration from the test runner alone. Without an explicit inventory the collector uses per-file `classifications` from config, or marks tests `unclassified`.

For an explicit inventory, put a small `.mts` script in the project's `.agents/docs/` and run it with Node. Replace these absolute paths and verify the fixture aliases against their definitions before including them:

```ts
import { readFileSync, writeFileSync } from 'node:fs';
import { extractTests } from '/absolute/skill/scripts/inventory.mts';
const root = '/absolute/project';
const path = 'test/e2e/example.spec.ts';
const tests = extractTests(path, readFileSync(`${root}/${path}`, 'utf8'),
  { type: 'acceptance', reason: 'Verified browser journey using the admin fixture.' }, ['adminTest']);
writeFileSync(`${root}/.agents/docs/repo-lens-tests.json`, JSON.stringify(tests, null, 2));
```

Extend the input list to every intended test file and classify mixed files per callback. The helper supplies stable IDs and physical source ranges. Omit `testInventory` to use automatic extraction until the explicit inventory exists; never point at a missing file.

Sampling is deterministic SHA-256 ordering of `seed:id` within each type, preferring a different file for each of the five positions. Reuse the seed for repeatable reviews; change it deliberately for a new periodic sample. This is an inspection sample, not a statistical quality estimate.

## Evidence

JS/TS runs also capture `flog-ts/1` per-function weighted scores and complete contribution records. The Hotspots Flog TS tab opens the explanation and source. [Scoring and standalone CLI](flog-ts.md). Existing snapshots without that measurement remain unmeasured until a fresh run.

`bflog-code` measures complexity, function size and duplicate groups in one pass. Groups need mass 50 or greater and at least two locations in audited source. Each file counts a group once. Run a fresh audit to measure older snapshots.

Each run stores its source/config receipt, raw logs, artifact hashes, and normalized report JSON. The source read layer rejects credential-like paths, files outside root, and symlinks. Keep the selected scope narrow enough to exclude generated/vendor code and unrelated worktrees. Analyzer/tool failure must remain visible even when other collectors succeed.

Artifact receipts retain the original root-relative `sourcePath` separately from the captured evidence path. Coverage and static adapters resolve this exact identity. Legacy receipts without it require a fresh capture before those imports can be measured. SHA-256 covers raw bytes, including binary artifacts. Descendant stdout/stderr are captured through parent-owned pipes; the timeout covers inherited output, and descendants never receive the final log descriptor.

Set `compareTo` to a full recorded commit or a unique commit prefix to select the [Changes](changes.md) baseline. Collection rejects an unknown or ambiguous commit. With several snapshots of one commit, the latest matching record wins. Omit the key to compare with the latest different source digest.
The live server reuses a loopback port derived from the audited checkout so browser drafts survive restarts. Use `serve CONFIG.json PORT` to reopen a previous origin or run another report concurrently. Reuse that port for the same drafts. On a file, select a measurement to see the exact argv, checkout and scan scope, then confirm. Each result links to its `run.json` receipt under `.agents/screenshots/repo-lens-live/`, including exit status and paths and hashes for the log and artifacts. Suite and cross-file measurements verify the audited source, test and support inventory before and after execution. Disposable copies omit credential paths and symlinks in the source checkout. Configured suites may still need external services. Missing adapters and out-of-scope files retain a missing reading. A saved HTML copy can show the command to launch the runner. Use the isolated checkout and isolated service configuration required by the project's suite.
