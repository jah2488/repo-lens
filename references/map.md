# Map: architecture, request flows and data model

The Map page draws three views from one cited document: lanes of components and their connections, ordered request flows with an animated step sequence, and the tables behind them. Layout and drawing come from the MIT [PR Lens](https://prlens.dev) renderer and schema, pinned to exact versions in `package.json`. The document is validated by that schema before it is drawn, and each image is a self-contained SVG with no script.

The map is hybrid. The collector measures a skeleton of static imports. The auditing agent supplies the grouping, labels, runtime connections, flows and tables, and cites source lines for each. `collect` rejects a map whose citations do not resolve.

## Authoring

Set `map` in the config before the run. After the run, write the file it names, then run `collect`. A map file left over from an earlier snapshot stops `run` at its final collect step with "Agent map belongs to a different source snapshot", as a stale review does. The captured run stays valid: rewrite the map with the new digest and run `collect`.

Read the entry points, routing, job and queue definitions, outbound HTTP clients and schema files before drawing. Trace each flow through its callers. Aim for 8 to 40 nodes: a node is a component a reader would name, such as a route group, a service, a queue or an external API, and it owns whole files. Choose three to five flows that matter, such as the main write path and one background job.

```json
{
  "sourceDigest": "copy from snapshot.json",
  "title": "Broadcast sending",
  "summary": "How a broadcast reaches its recipients.",
  "limitations": ["The admin area was not traced."],
  "lanes": [{ "id": "web", "label": "Web", "subtitle": "Next.js" }, { "id": "external", "label": "External" }],
  "nodes": [
    { "id": "queue-route", "label": "POST /api/broadcasts/queue", "kind": "route", "lane": "web", "summary": "Validates and enqueues.", "files": [{ "path": "app/api/broadcasts/queue/route.ts" }] },
    { "id": "postmark", "label": "Postmark", "kind": "external", "lane": "external", "subtitle": "Email API", "files": [] }
  ],
  "edges": [
    { "id": "route-postmark", "from": "queue-route", "to": "postmark", "kind": "http", "label": "POST /email/batch", "files": [{ "path": "app/api/broadcasts/queue/route.ts", "startLine": 41, "endLine": 47 }] }
  ],
  "flows": [{
    "id": "send", "title": "Sending a broadcast", "summary": "From the composer to the provider.",
    "participants": [{ "node": "queue-route" }, { "node": "postmark" }],
    "messages": [{
      "id": "batch-post", "from": "queue-route", "to": "postmark", "label": "POST /email/batch", "kind": "sync", "repeat": 4,
      "note": "500 messages per call.",
      "files": [{ "path": "app/api/broadcasts/queue/route.ts", "startLine": 41 }],
      "payload": { "request": { "type": "EmailBatch", "shape": "{ Messages: Email[] }", "sample": { "Messages": [{ "To": "a@example.test" }] } } }
    }]
  }],
  "dataModel": {
    "stores": [{ "id": "main", "label": "Main", "platform": "Postgres" }],
    "tables": [{ "id": "broadcasts", "label": "broadcasts", "store": "main", "columns": [{ "name": "id", "type": "uuid", "key": "primary" }, { "name": "org_id", "type": "uuid", "key": "foreign" }], "files": [{ "path": "db/schema.ts", "startLine": 12, "endLine": 20 }] }],
    "relations": [{ "id": "broadcast-org", "from": { "table": "broadcasts", "column": "org_id" }, "to": { "table": "orgs", "column": "id" } }]
  }
}
```

Rules the collector enforces:

- `sourceDigest` matches the run.
- Every cited path is in the report's source inventory, and every line range exists. Add schema or config files to `support` before the run when the map cites them.
- A file belongs to one node. A node with no files is something outside the repository.
- Every edge, flow step and table carries at least one citation with a `startLine`.
- Every column name appears as a whole word inside its table's cited lines. Types are not checked.
- `delta`, `previousType`, `changedPaths`, `badges` and a payload's `before` are refused anywhere outside a payload `sample`. Change marks are derived, and a badge on a card would read as a measurement.
- The PR Lens schema's own limits apply: ids, labels up to 120 characters, at most 256 nodes, 16 lanes, 16 flows of 2 to 12 participants and 1 to 64 steps, type names with no defaults or literals in them. Node kinds: `service`, `app`, `module`, `function`, `route`, `job`, `queue`, `datastore`, `cache`, `external`, `ui`, `config`, `test`, `package`, `other`. Edge kinds: `call`, `http`, `rpc`, `event`, `queue`, `data`, `dependency`, `render`, `other`. Step kinds: `sync`, `async`, `return`, `self`.

Payload samples come from fixtures, types or tests in the repository. Use reserved example domains and placeholder values; never copy real customer data or secrets into a map.

## Moving around the drawing

The mouse wheel zooms about the pointer, and dragging pans. A drag never selects the card it started on; a plain click does. Zoom out, Zoom in and Fit do the same from the keyboard, and Fit returns to the fitted view. Full screen gives the drawing and its panel the whole window, scales the drawing to fill it, and ends with Escape or the same button. Changing lens starts fitted again. The same controls work inside a tour stop.

## Evidence states

- **Measured import**: a static runtime import joins a file of the edge's `from` node to a file of its `to` node, in that direction. The skeleton covers top-level JS/TS `import` and `export … from` statements with relative paths, and Ruby `require_relative`. Type-only imports, dynamic `import()`, `require()`, package imports and path aliases do not count.
- The [conventions](conventions.md) import detectors use the same scan and keep each literal package specifier, repeated import line and resolved inventory target. Ruby literal `require` supplies package sites. Only resolved relative sites join map nodes.
- **Source-supported**: every other edge, every flow step and every table. The connection rests on the cited lines and the reviewer's reading of them.

The page lists what the map leaves out: measured imports between two nodes that no edge joins, and source files that belong to no node. Treat both as unreviewed scope, and either draw them or say why not in `limitations`.

## Overlays

**Agent lines** pools agent-attributed lines across a node’s source files and divides by their lines attributed to commits. It uses the existing thirds ranking. A missing source-file reading or empty denominator leaves the node unmeasured. See [Git provenance](provenance.md).

Coverage, complexity, file changes, findings and diagnostics roll up to each node from its files. Colors rank the nodes on the current view into thirds against each other; they set no threshold, and fewer than three distinct values leave the cards uncolored. A node with no measurement shows as unmeasured, and one with no review as not reviewed.

Coverage and complexity cover only the files that were measured, and the chip and panel say how many of the node's files that is. Diagnostics show a count only when a completed scan declared every one of the node's files in its scope; otherwise the node is unmeasured. File changes sum each file's commits in the churn window, so one commit touching two of a node's files counts twice.

## Comparing with a base ref

Set `mapBase` to a Git ref, such as `main`, before the run. The collector diffs the audited working tree against the merge base and marks:

- a node **added** when none of its files exist at the base, and **modified** when any of them changed;
- an edge, flow step or table **added** when every cited line was inserted (a new file, or a hunk that replaced no base lines), and **modified** when any cited line was inserted or rewritten. A rewritten line cannot establish that its element is new, so a new call written over an old line reads as modified;
- a node with no files **added** when every edge reaching it is added.

Text deleted from inside a cited range also marks the element modified.

Removed elements are declared by the agent with `"removed": true` and cite lines at the base commit. The collector accepts a removal only when the cited file is gone or the change erased some of the cited base lines. A removed connection carries no evidence state. Removed columns and changed column types are not derived.

Limits: change marks come from diff hunks under cited lines, so an edge whose behavior changed in an uncited helper stays unmarked. A renamed or moved file reads as added. Paths that Git C-quotes (containing a quote, backslash or control character) are not matched. A base ref that cannot be resolved leaves the map unmarked and adds a stated limit; a map that declares removals then fails, since a removal cannot be checked without its base.

## Not built

History backfills carry no map, since they run without agent review. A [tour](narrative.md) stop can open the map on one element, which covers what PR Lens calls a walkthrough. Its hosted canvas, inline PR comments and its code review are outside this report.
