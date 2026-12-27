# Source review rubric and contract

Apply the principles to concrete design choices and consequences. A metric or style disagreement alone is not a violation. Prefer a clear example with a traceable mechanism over a long checklist of speculative findings.

## Test review

Read the full selected test, its fixtures, setup/cleanup, helpers, and relevant implementation. Identify its actual boundary:

Review verdicts assess source quality; suite execution status is independent. Never claim a selected test passed without a matching execution result.

- Unit: isolated logic with in-memory values or fakes, including SQL builders and parsers of synthetic strings.
- Integration: real cooperation across modules, a database, HTTP server, filesystem, or subprocess. State each stubbed boundary.
- Acceptance: a user-facing journey through a browser or public interface. State whether authentication, transport, or persistence is bypassed.
- Source-contract: assertions about implementation/configuration text or structure. Keep these distinct from executing the behavior named in the title.
- Retain additional real repo types, such as property, contract, visual, performance, or system tests, with a boundary definition.

Inspect independent expected values, positive/negative cases, broad errors that accidentally pass, missing awaited assertions, shared fixtures, wall-clock dependence, cleanup, overmocking, tests that reproduce the implementation, snapshots without an oracle, and titles claiming more than assertions establish. Strong tests deserve positive assessment. Do not infer test quality from line coverage.

For failure sensitivity, name a concrete defect that should fail and one that could pass. An unexecuted mutation is an inference. If performing mutation checks, isolate them, restore source, capture red/green results, and never present a changed application as the audit target.

## Design lenses

Corey Haines explains Kent Beck's four rules: tests pass, intent is expressed, knowledge is not duplicated, and unnecessary elements are removed. Test-passing conclusions require execution evidence; source inspection can evaluate the other rules only within its reviewed scope. Source: [Understanding the Four Rules of Simple Design](https://leanpub.com/4rulesofsimpledesign).

Clean Code heuristics: names communicate domain intent; functions have coherent responsibilities; errors carry meaning; side effects and boundaries are explicit; tests remain readable and sensitive to behavior. Prefer demonstrated maintenance/correctness consequences over fixed function-size rules. Source: [Robert C. Martin on responsibility and reasons to change](https://blog.cleancoder.com/uncle-bob/2014/05/08/SingleReponsibilityPrinciple.html).

Engineering principles for review

1. Write less code; favor deletability.
2. Make coupling visible and keep connascence local and weak.
3. Prefer pure functions and immutable data; avoid shared mutable state.
4. Keep a functional core with effects at explicit boundaries.
5. Match expected behavior, then improve the experience.
6. Let methods tell a coherent story; validate at boundaries.
7. Comments explain reasons and constraints.
8. Maintain meaningful, reliable tests that fail for the intended reason.
9. Make side effects and downstream consequences explicit.
10. Use simple static types to rule out invalid states.
11. Carry immutable domain values across boundaries.

Consider whether code needs to exist, what is settled versus volatile, effects beyond the module, deletability/coupling, likely rework, surprising behavior, and the boundary between pure decisions and I/O. A small configuration or existing capability can be the best recommendation. Preserve justified differences between consumers; similar-looking syntax alone does not establish shared knowledge.

## Recurring patterns

Look for repeated domain constants, duplicate parsers or transport policies, incomplete results presented as complete, broad catches that change error meaning, repeated primitive/hashes crossing boundaries, implicit state, time-order assumptions, and tests that encourage the wrong abstraction. Follow callers and inspect existing shared helpers before recommending an extraction. Each finding needs at least two actual occurrences. Record counterevidence, such as intentionally different contracts or an existing parity check.

Give each finding an explicit `assessment`:

- `measured`: a deterministic signal was recorded; a defect is unproven.
- `source-supported`: source establishes the observation; the harmful consequence may still be unproven.
- `needs-investigation`: the proposed mechanism needs tracing or a deterministic experiment.
- `reproduced-defect`: an executed run and captured evidence establish an expected/actual discrepancy. Supply `reproduction` with `runId`, `artifact`, `expected`, and `actual`. The artifact must be that run's captured log or artifact, with a SHA-256 receipt; blocked/skipped runs cannot qualify. Collection validates the underlying artifact hashes before accepting the review. A matching receipt establishes provenance; the reviewer must still establish that its contents demonstrate this particular defect.

Legacy `confidence: "verified"` maps to `source-supported`, and `"hypothesis"` maps to `needs-investigation`. Legacy prose never automatically upgrades a finding to `reproduced-defect`. A repeated hash allocation does not establish a memory leak or drift by itself. Do not turn a local pattern into a repository-wide prevalence claim.

## Review JSON

Write the config's `review` path. Every citation must resolve to the report's source inventory. Add relevant config files to `support` before the run when they form evidence.

```json
{
  "sourceDigest": "copy from snapshot.json",
  "reviewedAt": "ISO timestamp",
  "scope": "Files, areas, sample strategy and limits actually reviewed.",
  "limitations": ["Mutation checks were not executed."],
  "principles": [{
    "id": "D1", "title": "Specific observed problem", "severity": "medium",
    "principle": "Rule name", "observation": "What source shows.",
    "consequence": "Concrete effect; qualify predictions.",
    "recommendation": "Smallest useful correction.",
    "assessment": {"state":"source-supported","note":"Source establishes the observation; the proposed runtime consequence has not been reproduced."},
    "evidence": [{"path":"src/example.ts","line":12,"endLine":18}],
    "counterevidence": "Strongest alternative explanation checked.",
    "verification": "Executed falsifier or explicitly unexecuted proposed test."
  }],
  "patterns": [],
  "tests": [{
    "id":"copy exact sample ID", "verdict":"mixed", "intent":"Actual behavior tested.",
    "assertions":"What the oracle establishes.", "isolation":"Real and fake boundaries.",
    "failureSensitivity":"Executed evidence or qualified inference.",
    "recommendation":"Keep or a specific improvement."
  }],
  "checklist": [{"rule":"1. Write less code","status":"reviewed","note":"Scope and finding IDs, or why not reviewed."}]
}
```
## Architecture and harness guidance

On a source-supported or reproduced finding, add a `guidance` object when the evidence supports both a code change and a prevention task.

| Field | Required evidence or decision |
| --- | --- |
| rationale | Explain in plain language where the decision lives, what can go wrong, and why this matters to the next change. |
| design | Name the architectural change, a local exemplar and the future edit it simplifies. |
| preserve | Identify the behavior and compatibility boundary to protect. |
| baseline | Cite the relevant revisions, design, repeated agent choices, current instructions and the test or harness gap. Separate observed changes from hypotheses about cause. |
| harness | Specify the smallest change to an existing check, agent instruction or fixture. |
| reject | Give an executable case that distinguishes the earlier bad implementation. |
| accept | Give a valid case the same check must allow. |
| evidence | Supply captured source locations using path, line and optional endLine, including the relevant harness or instructions. |

Use the finding's own evidence for the affected code. Additional guidance citations support the tasks without labelling an instruction file or a positive exemplar defective. For a suspected concern keep the investigation task and state what would establish or refute it.

Allowed severities: `high`, `medium`, `low`. Prefer the assessment states above; old confidence values remain accepted for existing reports. Test verdicts: `sound`, `mixed`, `concern`. Review-rubric checklist statuses: `reviewed`, `finding`, `not-reviewed`. The `patterns` entries use the same finding structure and require two distinct source locations. No findings is a valid result; include the reviewed scope and limitations. Supply all selected test reviews before final delivery.

Keep review ids unique across principles and patterns. The prefix `fp_` is reserved. The collector derives `computed` and `fingerprint` and rejects either field in authored reviews.

Identity follows the principle and the distinct cited paths and innermost measured function names. Same-named functions in a file take suffixes in line order: `close`, `close~2`, `close~3`. Moving lines within a function preserves identity. Adding a citation in another function or wrapping cited code in a new named function changes identity, as can renaming, moving or reordering a same-named function.

To preserve identity across such a change, add `"continues": "fp_123456789abc"` from the latest reviewed audit of a different snapshot. The previous finding must record the same principle. A matching computed hash then carries the fingerprint forward on subsequent reviews. If the computed hash and the continuation identify different prior findings, collection stops. When two findings cite the same functions under the same principle, merge them or cite the lines that distinguish them.

Agent-task verification checklists are separate from this rubric checklist. Their manually recorded results never promote a finding's assessment. See [Task export](tasks.md).

Use `resolved` for a finding fixed since the comparison audit. Copy its fingerprint, explain the fix in a nonblank note, and cite at least one current source range. Collection checks the fingerprint against the selected record, checks integer line bounds, and rejects a finding also present in the current review. An undeclared disappearance stays unreported.

```json
"resolved": [{ "fingerprint": "fp_123456789abc", "note": "The queue rejects an item before appending past its limit.", "evidence": [{ "path": "src/queue.ts", "line": 12, "endLine": 15 }] }]
```
