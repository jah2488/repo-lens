# Test strength

Use the Files shortlist from a completed audit to select a few source files whose tests deserve a closer read. In an isolated copy of the same revision and working changes, use the project's installed Stryker runner and its existing test configuration. Set `mutate` to the literal shortlist paths. An empty shortlist needs no run. For example, extend the project's Stryker configuration with these fields:

```json
{
  "mutate": ["src/queue.ts", "src/dispatch.ts"],
  "reporters": ["json"],
  "jsonReporter": { "fileName": "reports/shortlist-mutation.json" }
}
```

In the Repo Lens config for that copy, give the command a time budget and capture a fresh artifact. Adjust the example 10-minute budget to the available time. Use a fresh report destination and keep generated files outside the source inventory.

```json
{
  "commands": [{
    "id": "shortlist-mutation",
    "argv": ["node_modules/.bin/stryker", "run", "stryker.shortlist.conf.json"],
    "artifacts": ["reports/shortlist-mutation.json"],
    "timeoutSeconds": 600,
    "note": "Mutate the two files selected from the previous shortlist."
  }],
  "mutation": {"format":"stryker","run":"shortlist-mutation","path":"reports/shortlist-mutation.json"}
}
```

Repo Lens never installs or starts Stryker on its own. The command runner executes the configured argv. Collection imports the captured JSON from the named passing run and verifies its identity and hash. Budget exhaustion, a failed command, missing evidence and import errors leave the measurement unavailable.

Coverage shows the killed fraction over killed, survived, timeout and no-coverage outcomes. Other statuses are excluded. A file without an eligible mutant has no killed share. Open **Test strength** on a file to inspect a survivor's line, mutator and replacement. A survivor shows that this change escaped the selected tests. Equivalent mutations preserve behavior. Check reachability, test configuration and the behavior an assertion could distinguish before proposing a test.
