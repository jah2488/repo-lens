# Historical deterministic audits

Use History to find changes in coverage, complexity, duplication, diagnostics and churn, inspect the affected source, and export a bounded investigation task. Measurements are reconstructed now against old source and tests. They do not establish what CI or production observed on the historical date.

Acceptance compares the scoped inventory and captured source against the selected commit's Git blobs, with replacement refs disabled. Setup-generated source in that scope, hidden tracked edits and byte changes are rejected. Exclude generated outputs from the source scope when they are build artifacts. Cache reuse rechecks captured source against the original repository's selected tree.

## Run

From the toolkit directory:

```sh
node scripts/history.mts plan .agents/docs/history.json --pilot
node scripts/history.mts run .agents/docs/history.json --pilot
node scripts/history.mts run .agents/docs/history.json
```

The pilot selects oldest, middle and newest available sampled revisions. The full run uses the same configuration and cache. Omit `--pilot` to backfill every sample. `--refresh` creates new attempts while preserving old evidence. `node scripts/history.mts render OUTPUT/history.json` refreshes presentation without executing checks. The equivalent npm entry point is `npm run history -- ...`.

Serve the output directory on loopback:

```sh
python3 -m http.server 9350 --bind 127.0.0.1 --directory .agents/docs/history
```

Open `http://127.0.0.1:9350/#history`. The standalone file shows tables and charts offline; source comparison fetches and verifies separate snapshot reports and therefore needs localhost HTTP. Charts, snapshot reports and exported tasks remain local.

## Configuration

`root`, `output` and `workspace` must be separate absolute paths. Put reports in `.agents/docs/` and disposable clones in `.agents/screenshots/`. `ref` is explicit and resolved once per run; no fetch is performed. Sampling follows the first-parent chain and chooses the most recent eligible ancestor at each UTC date boundary. The requested endpoint is preserved when deduplicating quiet periods. Dates before repository creation are explicit gaps. Complete local Git history is required.

```json
{
  "name": "My application",
  "root": "/absolute/project",
  "output": "/absolute/project/.agents/docs/repo-lens-history",
  "workspace": "/absolute/project/.agents/screenshots/repo-lens-history-clones",
  "ref": "origin/main",
  "stepDays": 7,
  "setup": [],
  "audit": {
    "source": ["src/**/*.ts"],
    "tests": ["test/**/*.ts"],
    "scope": "Application source and configured tests",
    "limitations": [],
    "commands": [],
    "sampleSeed": "history-v1",
    "churnDays": 90
  }
}
```

An omitted `to` means today's UTC date; omitted `from` means twelve weeks before `to`. Set explicit `from`/`to` as `YYYY-MM-DD` for a reproducible range. Set `stepDays: 3` and a narrower range to inspect an interesting interval. This changes sampling, not existing evidence. No background scheduler or browser execution service is installed.

`audit` accepts the ordinary deterministic audit settings documented in [running.md](running.md), except `name`, `root`, `output`, `review`, `testInventory` and `asOf`, which history owns. Supply real test/coverage and static-analysis commands: an empty command list deliberately leaves them unmeasured. Old agent reviews and manually corrected inventories cannot transfer between source digests.

`setup` is a sequence of explicit command specs, with the same argv/artifact/timeout format as audit commands. Use each revision's lockfile and a compatible runtime on PATH. For npm, disable lifecycle scripts unless their necessity and effects have been reviewed. Use distinct empty user/global configurations because npm rejects loading `/dev/null` for both. A failed setup blocks subsequent setup and project commands; independent bundled analyzers still run. The ordinary runner strips inherited tokens and database URLs, but this is not a filesystem or network sandbox. Review historical test/setup side effects before running.

`pinRefs` optionally lists remote-tracking refs to set to each historical commit inside its clone. The source repository's refs and checkout remain unchanged. Both HEAD and tracked cleanliness are checked around execution.

`policyFiles` maps measurement families to repository-relative files whose contents affect measurement meaning. Available families: `coverage`, `complexity`, `clones`, `diagnostics`, `churn`. For example, `{"diagnostics":["scripts/dead-code.mts"],"coverage":["package.json"]}`. Include producer scripts/configuration read indirectly by custom commands. The selected paths are hashed separately for each revision; missing files have an explicit identity. Analyzer argv and tool versions also participate in comparison eligibility.

## Reading the timeline

Each panel uses the same sampled-date axis and its own units. Points identify complete or partial measurements; connecting segments require complete results with the same measurement basis. A missing metric remains a gap, never a healthy zero. Raw values remain inspectable even when numerical deltas are suppressed.

Coverage shows covered/measured executable lines and measured/source file counts. Native Node coverage can omit files that were never loaded; the broader inventory makes those omissions visible. Complexity panels use nearest-rank p95, while file tables use function peaks. Duplication counts groups. Flog TS and bflog scores have separate trends. Static counts require a successfully imported diagnostic report. Churn uses the configured lookback ending at the historical commit time, not reconstruction time.

Choose Before and After to compare files, sort numeric columns, or filter a path. Added/removed paths are explicit; renames are not inferred. Source inspection verifies the captured source hashes, collapses the shared prefix/suffix and shows the exact differing region side by side. This is not minimal line alignment; unchanged lines inside the differing region may repeat. Large regions show the first 600 lines on each side with links to complete snapshots.

Create task preserves both revision identities, source hashes, captured report/log paths, measurement eligibility, uncertainty and the existing verification checklist. It opens the same editable task workflow as ordinary findings. A metric change cannot enable Fix confirmed defect. Confirm the concern in the intended current checkout before repairing it.

## Evidence, cache and failures

`history.json` indexes sampled boundaries and captured reports. Each attempt retains its config, source snapshot, toolchain receipt, command logs/artifacts and normalized report. A cache hit verifies report/config/snapshot/toolchain hashes, embedded source identities and raw run evidence. Cache identity includes commit, audit/setup recipe, policy-file configuration, toolkit source/lockfile identity, runtime, resolved executable fingerprints and absolute script-file arguments. Range/cadence changes can reuse an already audited commit. External services, indirect external imports/configuration, arbitrary global tool dependencies and nondeterministic tests are not made hermetic by this cache; refresh after changing unrecorded prerequisites.

Attempts are immutable and retained. Failed setup and partial reports are cached with their explicit statuses; use `--refresh` after repairing prerequisites. A root-level `.history.lock` prevents overlapping runs. If a process was interrupted, verify the recorded PID is no longer this history process before removing its stale lock. Clones and dependencies consume disk; clean only named disposable clone directories after keeping the reports you need. Exported source-directory references cease to be runnable when their clones are removed; captured source remains embedded in each report.

The CLI can finish successfully with partial snapshots because it produced the requested evidence report. Inspect snapshot and run states rather than treating the CLI exit code as a green application suite. Fatal configuration, lock and evidence-integrity errors stop execution. Historical environment failures are not proof of historical application defects.

Direct `collect` with `asOf` and an explicit `state` directory writes state there.
