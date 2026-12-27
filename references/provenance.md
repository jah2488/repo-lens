# Git provenance

Under **Hotspots → By check**, **Folder activity** ranks folders by distinct non-merge commits touching a captured descendant. Its weekly counts run oldest to newest and use the same window as file churn. **Edited together** ranks file pairs by the number of commits that touched both paths, starting at two shared commits. Search either path to filter the full ranking. Both views use the audit's current source, test and support file inventory.

The Files tree shows the same distinct folder totals. Older reports that only recorded per-file counts label their sum as file touches. Collect a fresh report to see distinct commits and pairs.

Evidence shows the configured identity patterns and totals for non-merge commits reachable from the audited commit in the churn window. Each commit counts once in the window and once per changed path in its file breakdown. Renames count as delete/add. Historical audits collect commit shares and skip blame.

Matching is case-insensitive across the raw author, committer and Git-recognized `Co-Authored-By:` trailers. Built-in alphanumeric names match whole tokens separated by characters other than letters and digits. Built-ins containing punctuation and all configured agent and human patterns match literal substrings. Built-in agent patterns are `claude`, `anthropic`, `codex`, `openai`, `copilot`, `cursor`, `devin`, `aider`, `gemini`, `[bot]`, and `noreply@anthropic.com`. Add patterns with `provenance.agents`. Any agent match makes the commit agent-participating. Of the remaining commits, only a match in `provenance.humans` counts as human. The rest are unknown. With no human patterns, every unmarked commit is unknown.

Files and Understanding show agent lines divided by lines attributed to a commit, including unknown origins. Hover the percentage for all four counts. Working-tree additions and replacements count as uncommitted. An empty file or a wholly new file has no percentage. Map pools counts across the node's source files and ranks measured shares in thirds. A missing source measurement leaves the node unmeasured.

Blame uses the captured source against the audited commit. It includes commits older than the churn window. Only source-role files get line counts. Set `provenance.blame` to `false` to skip the work. A failed file has a limitation in Evidence. Shallow history can attribute older lines to the shallow boundary.

For unchanged files, audits try `bblame` on PATH or the program set by the top-level `bblame` option. Git handles changed files, incompatible settings and failed or missing batches. Older Git versions that reject `--contents` with a commit leave changed files unmeasured. Git provenance lists files read by each program, excluding cache hits and new files.

Trailers can be missing or added by hand. Squash merges attribute surviving lines to the merger. Blame follows lines and cannot establish who originated an idea. See [audit state](state.md) for cache identity and invalidation.
Repo Lens includes our adapter scripts/bblame.mts for an optional unpublished program and falls back to git blame without it.
