# Agent task export

Reach for a task when you want to investigate a concern, strengthen its regression test, or repair a reproduced defect in Claude or Codex. Create a task from a finding, the focused file view, a function row, or the source dialog's explicitly file-scoped action.

## Modes

- Improve architecture creates an editable code task from a reviewed finding’s proposed design and the behavior it must preserve.
- Improve agent harness creates an editable task for the proposed test, instruction, or automated check, including the known-bad case and the control it must accept. Both guided modes require source-supported or reproduced findings with authored guidance.

- Investigate: trace the contract and try to refute the concern; return a reproduction or counterevidence and a proposed correction. Production-code repair is outside this mode.
- Add regression test: establish intended behavior and demonstrate a meaningful test's failure sensitivity. Report a refuted concern or unclear contract rather than manufacturing a failure.
- Fix confirmed defect: available for findings with `reproduced-defect` evidence. Recheck the reproduction on current source, show a failing regression, implement the smallest correction, and validate it. Metric/file tasks require investigation or test work first.

Edit the task title and Markdown instructions. Copy Markdown or download the complete task, including its evidence and verification checklist. Export never executes commands or sends the task to another agent. If clipboard access is denied, the preview is selected for manual copying and download remains available.

## Evidence and verification

The export includes the audited directory, revision and source digest, report location, source anchors and hashes, evidence state, observation and counterevidence, limits, and historical commands with statuses and absolute evidence paths/hashes. Long argv arrays are available in the referenced `report.json`. Historical commands are evidence, not promises that the same command is safe or appropriate in a different checkout. Review dependencies and artifact destinations before rerunning.

The four checklist items cover source/contract validation, reproduction or regression, applicable test/static checks, and final diff/counterevidence review. Each accepts pending, passed, failed or blocked plus evidence notes. Record exact commands, the tested revision, expected/actual results, and artifact paths. A passed selection without evidence remains incomplete.

When every check has a passed result and evidence for the current task instructions, the status reads **Checks recorded (manual)**. This is a manual attestation. It does not independently verify the evidence, mark a finding fixed, or change its evidence state. Failed and blocked outcomes remain explicit.

Editing task instructions invalidates earlier checklist results while retaining their notes. Recheck and update the affected results. New source, finding context, report directory, mode, or run receipts cannot silently reuse an old task's checks.

## Local drafts

Each target and mode retains its own draft in browser local storage, bound to the report source and evidence identity. Reloading the same report in the same browser restores its draft. Moving to another browser/origin does not transfer drafts; downloading Markdown provides a portable copy. There is no task-import or cross-audit migration workflow in this slice.

Storage failure is visible and does not prevent export. Regenerate a task when its report/source or execution evidence changes. Refresh the cited code in the intended working checkout before asking an agent to edit it.

## Checking an export

Compare the Markdown preview with the downloaded file. Open the named report/logs and compare SHA-256 receipts; follow source anchors in the audited revision. Confirm that legacy source observations read **Source-supported concern**, that unproven findings cannot enter fix mode, and that an incomplete checklist says **Awaiting verification**. The checklist deliberately records uncertainty instead of treating an agent's completion message as proof.
