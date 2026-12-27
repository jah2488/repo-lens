# Checking an audit in CI

Set the optional `gate` object in the audit configuration before running the audit. Each key enables one condition. Omitted keys, false switches and empty lists are off. Changing a gate setting changes the configuration identity and requires a fresh run.

```json
{
  "gate": {
    "regressedFixes": true,
    "newFindings": "high",
    "diagnostics": [{"run": "secrets", "rule": "private-key"}]
  }
}
```

| Condition | What fails | When it skips |
| --- | --- | --- |
| regressedFixes | A live fix has a regressed observation at this snapshot. | No live fix has a measured observation at this snapshot. A pass with partial coverage names the unmeasured fixes. |
| openFixes | A named live fix is open or regressed. Supply an array of fix IDs. | The ledger is missing, a named ID is absent, or its current reading is unmeasured. Withdrawn fixes are inactive. |
| newFindings | A finding added since the comparison audit meets the chosen severity of high, medium or low. | The comparison audit or either review is missing. |
| conventionDeviants | For a confirmed, unretired rule, any means a positive deviant count. Rise means its count increased. Use the lowercase values `any` and `rise`. | There are no confirmed, unretired rules, readings are unavailable, or rise has no previous count for the rule. Unscanned files leave a zero or an inconclusive comparison skipped. A positive count for any or an observed increase for rise still fails. |
| unresolvedDocClaims | Any unresolved claim for `any`, or an increase in the count for `rise`. Items identify the document, line and claim. | No claims were checked or rise lacks a comparable count. |
| orphanCandidates | The candidate count increased. Select `rise`. The output lists newly identified paths when the previous path list exists. | The scan or a comparison count is missing. |
| undeclaredImports | The import scan found an undeclared package. | The dependency reading is unavailable or the scan is incomplete and found no violation. |
| unimportedDependencies | A newly added runtime dependency has zero measured source imports. Imports confined to tests still qualify. | The comparison or import count for an added runtime package is unavailable. |
| diagnostics | A static analysis produced a diagnostic matching a named run and optional rule, including diagnostics imported from a failed SARIF invocation. Supply an array of selectors. | The named command or its adapter did not complete, or the report lacks diagnostic data. |
| failedCommands | A configured command failed or was blocked. | There are no configured commands, or a configured command was skipped or has no result. |

A measured violation fails the condition even when another item is unmeasured. Its reason names the gap. With only gaps the condition is skipped. Evidence evaluates the embedded report with the same function as the CLI.

```sh
node tools/repo-lens/scripts/audit.mts run config.json
node tools/repo-lens/scripts/audit.mts check config.json
```

Check verifies the snapshot configuration and current inventory, then rebuilds the report in memory from captured runs, hash-checked evidence, current authored files and current documentation. It writes the summary to `gate.md` and the verdicts to `gate.json`. A saved report with a different verdict gets a stale-report notice. The gate trusts the output directory’s captured evidence, so run the audit and the check in the same CI job. Exit 0 means no condition failed, including when all conditions are off or skipped. Exit 1 means at least one failed. Exit 2 means check could not evaluate the report, for example because captured evidence is missing, a run status contradicts its exit code, or the source inventory changed.

## GitHub Actions

This example assumes the project vendors Repo Lens under tools/repo-lens, commits its project settings in repo-lens-ci.json and supplies the dependencies its configured commands need. Commit the previous audit record in the project's state directory to enable comparisons. CI has no agent review unless one is committed for the exact source snapshot. Without it, newFindings is skipped. A configured review file bearing a stale digest is rejected during collection.

```yaml
name: Repo Lens
on: pull_request
permissions: {}
jobs:
  audit:
    runs-on: ubuntu-latest
    permissions:
      contents: read
    outputs:
      summary: ${{ steps.upload.outputs.artifact-id }}
    steps:
      - uses: actions/checkout@v4
        with:
          persist-credentials: false
          fetch-depth: 0
      - uses: actions/setup-node@v4
        with:
          node-version: '22'
      - run: npm ci --prefix tools/repo-lens --ignore-scripts --no-audit --no-fund
      - run: |
          jq --arg root "$GITHUB_WORKSPACE" --arg out "$RUNNER_TEMP/audit" \
            '.root = $root | .output = $out' repo-lens-ci.json > "$RUNNER_TEMP/config.json"
          node tools/repo-lens/scripts/audit.mts run "$RUNNER_TEMP/config.json"
      - id: check
        run: node tools/repo-lens/scripts/audit.mts check "$RUNNER_TEMP/config.json"
      - uses: actions/upload-artifact@v4
        id: upload
        if: ${{ !cancelled() && steps.check.outcome != 'skipped' }}
        with:
          name: gate-summary
          path: ${{ runner.temp }}/audit/gate.md
          if-no-files-found: ignore
  comment:
    needs: audit
    if: ${{ !cancelled() && needs.audit.outputs.summary && github.event.pull_request.head.repo.full_name == github.repository }}
    runs-on: ubuntu-latest
    permissions:
      pull-requests: write
    steps:
      - uses: actions/download-artifact@v4
        with:
          name: gate-summary
      - run: gh pr comment "$PR" --repo "$GH_REPO" --body-file gate.md
        env:
          GH_TOKEN: ${{ github.token }}
          GH_REPO: ${{ github.repository }}
          PR: ${{ github.event.pull_request.number }}
```

The project owns this workflow. Repo Lens installs nothing in CI itself. The comment job posts the saved file for same-repository PRs, including when the gate fails. Fork PRs retain the summary artifact. [GitHub Actions workflow permissions](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#permissions), [GitHub CLI comment options](https://cli.github.com/manual/gh_pr_comment).
