# Understanding

Understanding queues source files for human inspection. Paths with no recorded read or only stale reads come first. Within each group, agent line share descends, then commits in the churn window, then path. Each row opens the file's review workspace. Coverage requires a completed coverage run. Missing measurements have their own label.

| Read state | Evidence |
| --- | --- |
| Current | One receipt spans the whole file at its current SHA-256, with either outcome. |
| Partial | Current receipts cover part of the file. The covered count takes the union of inclusive ranges. Several receipts can cover every line while inspecting different rules. |
| Stale | Only older hashes have receipts. The row shows the newest recorded timestamp. |
| No recorded read | The repository has no receipt for this path. A person may have read it elsewhere. |

The summary counts files in each state and agent lines in files with a current whole-file receipt. An incomplete line measurement can leave the total unavailable. A missing read log appears above the queue. Older reports that skipped read measurement say so.

## Record a read

In file focus, choose the range, enter the rules, outcome and notes, then select **Record review**. **Download reviews** exports this checkout's workspace. From the download directory, run:

```sh
node /path/to/repo-lens/scripts/audit.mts record-reads /path/to/config.json repo-lens-reviews.json --by "Your name"
```

Recollect the report to show merged receipts. Understanding offers the same download and a command with this report's paths when this browser holds receipts absent from the captured repository log. A static report reflects the last collection.

The repository stores the reader, source path and hash, range, rules, outcome, original timestamp and merge time. Notes stay in the workspace and its export. Matching repository roots are required. Re-importing a receipt with the same path, hash, range, reader and recorded timestamp adds nothing. Commit the read log to protect its prefix on subsequent collections and merges.

A read is a person's claim about a particular version and scope. Only the reader runs the command. [Review workspace](workspace.md) describes the browser-local records.
