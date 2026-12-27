# Review workspace

Use Files to maintain an inspection queue and record what you examined. Filter by review state, or choose Unreviewed hotspots, Changed with missed lines, or Recurring concerns. The changed-code queue uses the report's declared churn window. Filters and numeric sorting restore when returning from file focus; Previous file and Next file follow that queue. Source dialogs retain their line or range in the URL for reopening and sharing locally.

The file table restores its horizontal and vertical viewport on return and reload. Imports deduplicate repeated receipts within the same payload before display, storage and download.

In file focus, enter the inclusive line range, rules or contracts inspected, outcome and notes. Drafts autosave; **Record review** explicitly adds a manual receipt. Each receipt retains the exact file hash, report digest, commit and timestamp. It records an inspection, not an executed test, confirmed defect or certification.

- Unreviewed: no receipt exists for that path.
- Stale review: receipts refer to different captured source.
- Partially reviewed: a current receipt covers part of the file.
- Reviewed, no findings in scope: at least one current whole-file receipt records no findings for its stated rules. Other rules may remain unreviewed.
- Findings noted: at least one current receipt records findings. A later no-findings receipt does not silently resolve an earlier concern.

Separate ranges may inspect different rules, so combining them does not imply a whole-file review. Changing dependencies or callers can invalidate a review's reasoning even when the file hash is unchanged; inspect each receipt's report/commit and notes. Existing agent findings remain their own captured evidence.

Records persist in this browser/origin, scoped by the audited root path. Separate checkouts and historical clone roots are distinct workspaces. **Download reviews** saves versioned JSON. **Import reviews** merges matching-root records, deduplicates exact receipts and preserves stale source records. Imports are manual assertions; a matching source hash does not establish the author's identity or the truth of the notes.

**Record repository reads.** After **Download reviews**, run `node scripts/audit.mts record-reads CONFIG.json repo-lens-reviews.json --by "NAME"` and recollect. The merge omits notes. The [Understanding page](understanding.md) counts browser receipts still awaiting that merge.

Each browser write appends its own batch so concurrent tabs cannot overwrite one another's records. Invalid saved batches are preserved and reported; valid batches remain readable. Download includes readable records, not the corrupt raw storage. Storage failure keeps this page's records in memory and warns to download before leaving. Review drafts remain browser-local; downloading receipts does not export an unrecorded draft.

This slice has no review deletion or resolution workflow. Task-result import and verification will follow separately; manual inspection never changes a finding's evidence state.
