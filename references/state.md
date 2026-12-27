# Audit state

State lives in `.repo-lens/` under the audited root. Set `state` to choose another relative directory. Exclude the directory from the source inventory. The legacy `fixes` file setting relocates only the ledger.

- `reads.json` holds a version-1 append-only array named `reads`. A person's workspace merge adds receipts without notes. Reads committed at HEAD must remain an identical prefix. [Understanding](understanding.md) describes the merge.
- `blame.json` is a derived version-1 cache. Its `entries` object maps each file SHA-256 to a bucket of entries with path, basis, four line counts and checksum. The basis identifies the audited commit and classification patterns. A checksum binds path, hash, basis and counts. A hit also requires the captured physical line count to match. Identical bytes at different paths can have different origins. Changes of HEAD invalidate entries, including same-content reverts. A shallow clone bypasses caching. Invalid entries are recomputed. The cache has no committed-copy comparison.
- `fixes.json` holds authored fix commitments, finding fingerprints and their measured history. Collection updates an existing ledger. See [Tour and tracked fixes](narrative.md).
- `conventions.json` holds [authored conventions](conventions.md), canonical examples and the engineer’s confirmations. Collection reads this file and records counts in the audit log.
- `audits.json` holds the newest 30 snapshots in collection order. Each record has a source digest, commit, generation time and reviewed findings with their id, title, fingerprint, computed hash, severity and evidence state. A missing review records `null`. A completed review with no findings records `[]`.

Each new record includes source-role files (path, SHA-256, line coverage count, peak cyclomatic complexity and shortlist membership), active map node, edge and table ids, and ledger fix ids and states. Missing measurements use `null`. A missing map or ledger also uses `null`. Active confirmed convention ids carry a deviant count, or `null` for an unmeasured rule. A missing conventions file records `null`. Older records can omit these sections.

Each source entry also records `mutation` as killed and total eligible mutants, or null. The optional `dependencies` array records ecosystem, name and resolved version for direct packages. A null version means resolution was unmeasured. A null array means the direct declarations were unmeasured. Include dependency inputs in `support` for manifest-only edits to generate distinct source digests.

The understanding field records current, partial, stale and absent read counts, total agent lines and agent lines in currently read files. Missing read logs have a null summary.

The upkeep field records orphan candidate and unresolved documentation claim counts. Each count is null when unavailable. Measured candidate paths are saved in orphanPaths, including an empty list for a measured zero. Documents outside the inventory do not change the source digest, so collecting a documentation-only edit outside that scope updates the existing record.

Collection saves state after report generation and rendering. Recollecting a digest replaces its record when its commit, findings or recorded measurements change. An identical observation keeps its timestamp and position. Retained records for other digests must match the committed copy in every field except `commit` and `generatedAt`. A first review may replace null findings with a list. Restore a changed record with Git. History backfills with no explicit state or ledger path skip both files.
Direct `collect` with `asOf` and an explicit `state` directory writes state there.
