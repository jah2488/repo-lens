# Tour and tracked fixes

Two agent-authored files turn an audit into a reading order and a set of measured commitments. The **tour** walks a reader through the findings in the order the reviewer chose. The **fix ledger** lists the fixes that follow from them, each with an acceptance check the collector evaluates on every later audit.

Set `tour` and any custom `state` directory in the config before the run. Configured paths are part of the configuration identity. Write the files after the run, then run `collect`.

## Fix ledger

Commit `.repo-lens/fixes.json` in the audited repository so later audits can check its history at `HEAD`. Set `state` to select another directory relative to the audited root. Keep every file in that directory outside the audit's `source`, `tests` and `support` globs. The legacy `fixes` alias takes a file path, conflicts with `state`, and will be removed after one release. Once the whole report has been built, `collect` records this audit's observation of each fix in the file; a run that fails earlier leaves it untouched, and a second `collect` on the same snapshot with the same readings leaves it byte-identical. A ledger inside the audited source is refused, because recording an observation would change the snapshot it measures.

Read the existing ledger before reviewing. Attach new findings to a fix that already answers the same concern, and add a fix only for a new one.

```json
{
  "version": 1,
  "fixes": [
    {
      "id": "F-1",
      "title": "Cover the queue route's rejection path",
      "why": "A malformed body reaches the provider call; no test executes the guard.",
      "findings": ["P1"],
      "check": { "kind": "coverage", "path": "app/api/broadcasts/queue/route.ts", "atLeast": 80 },
      "history": []
    }
  ]
}
```

Leave `history` empty on a new fix. The collector owns it.

### Checks

| `kind` | Fields | Met when |
| --- | --- | --- |
| `mutation` | `path`, `atLeast` (above 0, up to 100) | killed share reaches the percentage in a passing run with eligible mutants for the file |
| `dependency-imported` | `name` | a declared package has a static runtime import in a source file. Zero source imports is open. Missing declarations or import measurements are unmeasured. |
| `coverage` | `path`, `atLeast` (above 0, up to 100) | line coverage of the file reaches the percentage, and the configured coverage run passed |
| `complexity` | `path`, optional `function`, `atMost` | the highest cyclomatic complexity of the named function, or of the file, is at or under the limit |
| `clones` | `path`, optional `other`, optional `atMost` (default 0) | duplicate matches in the file, or shared by both files, are at or under the limit, and a completed scan declared the files |
| `diagnostics` | `path`, optional `run`, optional `rule` (needs `run`), optional `atMost` (default 0) | analyzer diagnostics on the file are at or under the limit, and a completed scan declared the file. With `run`, only that static-analysis run counts and only its declared scan can establish absence |
| `read` | `path` | a current whole-file receipt meets the check. Partial, stale and no recorded read are Open. A missing source path or read log is Unmeasured. See [Understanding](understanding.md). |
| `imported` | `path` | the skeleton scanned the inventory file and it falls outside the orphan candidate list. Candidates read Open. An absent file, scan gap or missing reading is Unmeasured |
| `doc-claims` | `doc`, optional `atMost` (default 0) | the checked document has at most the specified number of unresolved claims. A document outside the checked set is Unmeasured |
| `command` | `run` | the configured command with that id passed in this audit |
| `convention` | `rule`, `atMost` | the [active confirmed convention](conventions.md) has a measured or judged deviant count at or under the limit. An unmeasured rule leaves the check unmeasured. |
| `review` | optional `verdict` | the agent's verdict for this exact snapshot says so |

Prefer `command` for a reproduced defect: add its regression test as a configured command, and the fix is met when that command passes. Use `review` only when no measurement fits. A `review` verdict carries the snapshot it was written for and cited lines:

```json
{ "kind": "review", "verdict": { "sourceDigest": "copy from snapshot.json", "state": "met", "note": "The mailer call now sits behind the port.", "evidence": [{ "path": "lib/mail.ts", "line": 12, "endLine": 20 }] } }
```

### States

- **Open**: the check was measured and does not hold.
- **Met**: the check was measured in this audit and holds.
- **Regressed**: the check held on an earlier snapshot and fails now.
- **Unmeasured**: the audit could not evaluate the check. The file has no coverage, the suite failed, no completed scan declared the file, the command was blocked or absent, the named function was not found, or the `review` verdict belongs to another snapshot. A fix is never shown as met from an absence of evidence.
- **Withdrawn**: the fix has `"withdrawn": "reason"`. It keeps its record and is no longer evaluated.

Each fix holds one observation per source snapshot: the commit, the time, the state and the measured value. Running `collect` again on the same snapshot replaces that snapshot's observation.

### Rules the collector enforces

- Ids are unique and URL-safe. Every fix has a title, a reason, a findings list and a known check with in-range limits.
- Every observation is well formed, and a fix holds at most one per snapshot.
- A current `review` verdict cites lines that exist in this snapshot.
- When the ledger is committed, the copy at `HEAD` is the earlier record. Every fix there is still present, its acceptance check is unchanged (a `review` verdict may change), and every observation it holds for another snapshot is intact. New and existing fixes can accumulate observations across several audits between commits. On the Fixes page, each observation absent from the committed copy has a title explaining that it was recorded since the ledger was last committed and is taken as written. To change what a fix measures, withdraw it with a reason and track the new check under a new id. A committed copy that will not parse stops the run.
- An uncommitted ledger has no earlier copy, so none of the `HEAD` rules apply and its history is taken as written. Commit the ledger where history must be trusted. The comparison reaches one commit back: a deletion that is itself committed is not seen.

The Fixes page lists the review's findings that no live fix answers. With no review, it says the findings are unknown.

### Limits

- A `review` check is the agent's judgment. It is labelled as such and expires with the snapshot.
- A `clones` check counts each group once. A measured file with no matches can meet the check. Skipped and unsupported files stay unmeasured.
- Copy a `rule` id from a recorded diagnostic. A rule name its tool never emits reads Met once that tool's scan completes.
- A metric check can be satisfied without fixing the concern, such as a test that executes lines and asserts nothing. Pair a `coverage` check with a review of the test.
- The saved ledger links findings by fingerprint. You may enter a current review id such as `P1`. Collection resolves it before saving. A fingerprint absent from the current review stays linked and displays as “not reported in this review”. A snapshot with no review displays the fingerprint and “review not run”. Other unknown links are rejected.
- History backfills never read or write the ledger.

## Tour

The tour is one JSON file: a briefing, then chapters of stops. Write it last, after the review, the map and the ledger, because its stops stand on them.

```json
{
  "sourceDigest": "copy from snapshot.json",
  "title": "Broadcast sending, and where it can fail",
  "briefing": {
    "summary": "One route validates and enqueues; a worker drains the queue to the provider in batches.",
    "points": ["A malformed body reaches the provider call.", "The batch size is duplicated in two modules."],
    "unmeasured": ["The admin area was not traced.", "Coverage exists for the web package only."]
  },
  "chapters": [
    {
      "id": "sending", "title": "How a broadcast is sent", "summary": "Follow one request to the provider.",
      "steps": [
        { "id": "queue-call", "title": "The route hands off to the queue", "body": "Plain text. Blank lines separate paragraphs.", "anchor": { "kind": "map", "flow": "send", "step": "batch-post" } },
        { "id": "missing-guard", "title": "Nothing rejects a malformed body", "body": "…", "anchor": { "kind": "finding", "id": "P1" } },
        { "id": "guard-lines", "title": "Where the guard belongs", "body": "…", "anchor": { "kind": "source", "path": "app/api/broadcasts/queue/route.ts", "line": 41, "endLine": 47 } },
        { "id": "guard-fix", "title": "The tracked fix", "body": "…", "anchor": { "kind": "fix", "id": "F-1" } }
      ]
    }
  ]
}
```

Anchors:

- `finding`: uses this review's id and shows the finding with its evidence state and a task button.
- `convention`: give a rule `id` to exhibit its Conventions card, canonical example and current reading.
- `fix`: shows the fix, its check, and its state in this audit.
- `source`: shows the cited lines with three lines of context.
- `map`: opens the map on one element. Give exactly one of `node`, `edge`, `table` or `flow`; `step` goes with `flow`. With none, it opens the architecture lens.

Rules the collector enforces: the digest matches the run; the briefing has a summary, one to five points and a list of what is unmeasured; every chapter has a stop; stop ids are unique and URL-safe; every anchor resolves in this report.

Writing guidance:

- The briefing is what a reader keeps if they stop there. Lead with what the system does, then the few things that matter, then what the audit did not measure or review.
- Order stops so each one explains the next. Show the place on the map before the finding that lives there, and the finding before its fix.
- One idea per stop. State what the reader is looking at, why it matters, and what would show the concern is wrong.
- Keep the evidence state in the prose honest: a source-supported concern is not a defect.

The tour page lists the findings no stop reaches. A stop on a fix reaches the findings that fix answers. Leave a finding out on purpose, and the list shows it.

A report with a tour opens on it. Each stop has its own address, `#tour/<step id>`.
