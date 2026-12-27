# Project conventions

Write `conventions.json` in the configured state directory (default `.repo-lens/`). Propose a rule when recurring examples point to a project decision. Cite the canonical form and choose the cheapest detector that can check the statement.

```json
{
  "version": 1,
  "rules": [{
    "id": "http-client",
    "concern": "HTTP requests",
    "statement": "Use the shared HTTP client for service requests.",
    "example": { "path": "services/jobs.ts", "line": 3 },
    "status": "proposed",
    "detector": {
      "kind": "one-of", "files": ["services/**"],
      "canonical": "lib/http/**", "alternatives": ["axios", "got"]
    }
  }]
}
```

Ids are unique and URL-safe. A rule needs a concern, a statement and a canonical example whose path and line (optionally `endLine`) resolve in the current inventory.

## Detectors

| Kind | Example detector | Counted evidence |
| --- | --- | --- |
| `import-ban` | `{"kind":"import-ban","files":["web/**"],"specifier":"node:fs"}` | Each banned import line is a deviant. Each scanned file without one conforms. |
| `one-of` | `{"kind":"one-of","canonical":"lib/http/**","alternatives":["axios","got"]}` | Each alternative import line is a deviant. Files importing the canonical form alone conform. Files importing neither contribute to neither count. The optional `files` globs narrow or extend the default scope of source files. |
| `layer` | `{"kind":"layer","from":"web","to":"storage"}` | Each import line from a file owned by the first map lane into the second is a deviant. A scanned file in the first lane conforms when it has none. Both lane ids must exist on an authored map. |
| `naming` | `{"kind":"naming","files":["jobs/**"],"pattern":"^[a-z-]+[.]ts$"}` | Each basename that fails the expression is cited at line 1. |
| `pattern` | `{"kind":"pattern","files":["lib/**"],"forbid":"console[.]log"}` | Each matching line is a deviant. Comments and string literals count. Each file without a match conforms. |
| `judged` | `{"kind":"judged","verdict":{"sourceDigest":"COPY_FROM_SNAPSHOT","note":"Read both callers and their error handling.","conforming":1,"deviants":[{"path":"lib/send.ts","line":22}]}}` | The reviewing agent supplies the conforming count and cites each deviant. Omit the verdict until the review is complete. |

Only source and test files can contribute counts. Scope globs match inventory paths relative to the audited root. Compare package specifiers literally (`axios`, `node:fs`, `@scope/pkg`) or use `pkg/*` for any subpath under that prefix. Match repository imports against resolved paths, for example `lib/http/**`. Naming and pattern expressions use JavaScript regular expression syntax without delimiters or flags and have a 200-character limit.

For `import-ban`, `one-of`, `naming` and `pattern`, add an optional non-empty list of `except` globs to exclude files from all counts and scan gaps. For example, a detector that forbids direct Git calls in `scripts/**/*.mts` can use `"except": ["scripts/run.mts"]` to exclude the helper definition. Confirmation fixes these exceptions as part of the detector.

## Evidence

**Measured** counts cover the scanned scope. Import detectors use the [map skeleton](map.md) for top-level JS/TS runtime imports and re-exports, and literal Ruby `require` and `require_relative` calls. Type-only declarations, dynamic loads and path alias resolution fall outside the skeleton. Ruby uses line matching. Unsupported languages and JS/TS files with syntax errors appear under **Not scanned**. A partly scanned scope shows its counts alongside those paths.

**Judged** records the agent's reading of one source digest. Each deviant in a current verdict must cite a source or test location in that snapshot.

**Unmeasured** has no counts. It covers an empty scope, an entirely unscanned scope, a layer rule without a map, and an absent or stale judgment. A stale judgment needs re-review on this snapshot.

## Confirmation and retirement

Confirmation is the engineer's action. The agent leaves rules proposed unless the engineer explicitly instructs it to confirm a named id. From the toolkit directory, run the command with the config and the engineer's name, then collect the report again.

```sh
node scripts/audit.mts confirm CONFIG.json http-client --by "NAME"
node scripts/audit.mts collect CONFIG.json
```

Confirmation sets `status` to `confirmed` and records `confirmedBy` and an ISO timestamp in `confirmedAt`. The toolkit cannot verify the recorded name. Only active confirmed rules enter audit comparisons or back a fix ledger check. Proposals show their preliminary readings on the Conventions page. The project chooses any acceptance limit in its ledger.

Collection reads the authored file and writes measurements to the report and audit log. With a committed copy, collection checks every rule confirmed at `HEAD` still exists and retains its confirmed status, detector, statement and concern. A judged verdict may change with each snapshot. Proposed rules can be edited or removed. To replace a confirmed convention, set its `retired` field to a reason and add a rule with a new id. A retired card keeps the rule and reason without a reading. Checks against `HEAD` cover the working copy since the last commit. Without a committed copy, the rules are taken as written.
