import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildMap, importEdges, parseHunks, type Diff, type MapInput } from '../scripts/map-core.mts';
import { loadMap, renderViews } from '../scripts/map.mts';
import { digest } from '../scripts/core.mts';
import type { Finding, Report, SourceFile } from '../scripts/model.mts';
import { render } from '../scripts/audit.mts';
import { mapDiff as base, mapFiles as files, mapInput as map, mapReport as report } from './map-fixture.mts';

const file = (path: string, source: string, role: SourceFile['role'] = 'source'): SourceFile => ({ ...files[0], path, source, role, coverage: null, churn: null });
const build = (input: MapInput = map, diff?: Diff, from: Report = report) => buildMap(input, from, { diff });
const deltas = (items: readonly { id: string; delta: string }[]) => Object.fromEntries(items.map(item => [item.id, item.delta]));

test('import skeleton resolves relative JS/TS and Ruby imports to inventory files with their lines', () => {
  const ruby = [file('app/a.rb', "# frozen\nrequire_relative '../lib/b'\n"), file('lib/b.rb', 'B = 1\n')];
  assert.deepEqual(importEdges([...files, ...ruby]), [
    { from: 'app/a.rb', to: 'lib/b.rb', line: 2 },
    { from: 'app/routes.ts', to: 'lib/queue.ts', line: 1 },
    { from: 'lib/queue.ts', to: 'lib/schema.ts', line: 1 },
    { from: 'lib/worker.ts', to: 'lib/schema.ts', line: 1 },
  ]);
});

test('only static runtime imports count, resolved within the importer language', () => {
  const sources = [
    file('a.ts', "import type { B } from './b.ts';\nimport { type C } from './c.ts';\nexport type { D } from './d.ts';\nconst late = import('./e.ts');\nimport './dist.js';\nimport { x } from './pkg';\nimport './twin';\n"),
    file('b.ts', ''), file('c.ts', ''), file('d.ts', ''), file('e.ts', ''), file('dist.ts', ''), file('pkg/index.ts', ''), file('twin.rb', ''),
    file('r.rb', "=begin\nrequire_relative 'twin'\n=end\nrequire_relative('twin')\nrequire_relative 'b'\n"),
  ];
  assert.deepEqual(importEdges(sources), [{ from: 'a.ts', to: 'dist.ts', line: 5 }, { from: 'a.ts', to: 'pkg/index.ts', line: 6 }, { from: 'r.rb', to: 'twin.rb', line: 4 }]);
});

test('a snapshot map becomes a valid stored-style document with nothing marked as a change', () => {
  const result = build();
  assert.deepEqual(result.doc.lenses, ['architecture', 'data-flow', 'data-model']);
  assert.equal(result.doc.provenance.base.sha, result.doc.provenance.head.sha);
  assert.deepEqual([...new Set([...result.doc.nodes, ...result.doc.edges, ...result.doc.flows, ...result.doc.flows[0].messages, ...result.doc.dataModel!.tables, ...result.doc.dataModel!.tables[0].columns].map(item => item.delta))], ['unchanged']);
  assert.equal(result.base, null);
});

test('edges keep separate evidence states and the measured skeleton exposes what the map leaves out', () => {
  const result = build(map, undefined, { ...report, files: [...files, file('test/routes.test.ts', '', 'test')] });
  assert.deepEqual(result.basis, { 'routes-queue': 'measured', 'worker-mailer': 'source-supported' });
  assert.deepEqual(result.unmapped, [{ from: 'worker', to: 'queue', count: 1, example: { path: 'lib/worker.ts', line: 1 } }]);
  assert.deepEqual(result.unowned, ['lib/orphan.ts']);
});

test('an import grants the measured state only in its own direction, and still joins the pair', () => {
  const reversed = build({ ...map, edges: [{ ...map.edges[0], from: 'queue', to: 'routes', files: [{ path: 'lib/queue.ts', startLine: 2 }] }, { ...map.edges[1], id: 'queue-worker', from: 'queue', to: 'worker', files: [{ path: 'lib/queue.ts', startLine: 2 }] }] });
  assert.deepEqual(reversed.basis, { 'routes-queue': 'source-supported', 'queue-worker': 'source-supported' });
  assert.deepEqual(reversed.unmapped, []);
});

test('node signals aggregate measurements and never turn unmeasured into zero', () => {
  const { signals } = build();
  assert.deepEqual(signals.routes, { files: 1, coverage: { covered: 1, total: 2, files: 1 }, complexity: null, churn: 4, findings: null, diagnostics: null });
  assert.deepEqual(signals.queue, { files: 2, coverage: null, complexity: null, churn: null, findings: null, diagnostics: null });
});

test('partial measurement carries its file count, and findings and diagnostics stay on their own node', () => {
  const fn = (complexity: number) => ({ name: 'f', line: 1, endLine: 1, complexity, tokens: 1, nloc: 1, parameters: 0 });
  const finding = { id: 'D1', evidence: [{ path: 'lib/schema.ts', line: 1 }] } as unknown as Finding;
  const measured = files.map(item => item.path === 'lib/queue.ts' ? { ...item, coverage: files[0].coverage, functions: [fn(3), fn(9)], churn: { commits: 3, added: 1, deleted: 0 } } : item.path === 'lib/schema.ts' ? { ...item, functions: [fn(5)], churn: { commits: 3, added: 1, deleted: 0 } } : item);
  const { signals } = build(map, undefined, { ...report, files: measured,
    review: { sourceDigest: 'digest', reviewedAt: '', scope: '', limitations: [], principles: [finding], patterns: [], tests: [], checklist: [] },
    tools: [{ name: 'lint', version: '1', status: 'passed', detail: '', family: 'static', paths: ['app/routes.ts', 'lib/queue.ts'] }],
    staticFindings: [{ tool: 'lint', runId: 'lint', rule: 'r', severity: 'warning', message: 'm', locations: [{ path: 'lib/queue.ts', line: 1 }] }] });
  assert.deepEqual(signals.queue, { files: 2, coverage: { covered: 1, total: 2, files: 1 }, complexity: { max: 9, files: 2 }, churn: 6, findings: 1, diagnostics: null }, 'one of two files was scanned, so the node count stays unmeasured');
  assert.deepEqual([signals.routes.findings, signals.routes.diagnostics, signals.worker.diagnostics], [0, 0, null]);
});

test('a map for another snapshot, a missing or bad citation and a doubly owned file are rejected', () => {
  assert.throws(() => buildMap(map, { ...report, sourceDigest: 'other' }), /different source snapshot/);
  assert.throws(() => build({ ...map, edges: [{ ...map.edges[0], files: [{ path: 'app/routes.ts' }] }] }), /routes-queue.*line citation/);
  assert.throws(() => build({ ...map, flows: [{ ...map.flows![0], messages: [{ ...map.flows![0].messages[0], files: [] }] }] }), /flow step enqueue needs a line citation/);
  assert.throws(() => build({ ...map, dataModel: { ...map.dataModel!, tables: [{ ...map.dataModel!.tables[0], files: [{ path: 'lib/schema.ts' }] }] } }), /table jobs needs a line citation/);
  assert.throws(() => build({ ...map, edges: [{ ...map.edges[0], files: [{ path: 'app/routes.ts', startLine: 99 }] }] }), /Invalid map citation: app\/routes.ts:99/);
  assert.throws(() => build({ ...map, edges: [{ ...map.edges[0], files: [{ path: 'app/routes.ts', startLine: 2, endLine: 99 }] }] }), /Invalid map citation: app\/routes.ts:2/);
  assert.throws(() => build({ ...map, nodes: [...map.nodes.slice(0, 3), { ...map.nodes[3], files: [{ path: 'lib/worker.ts' }] }] }), /lib\/worker.ts belongs to both worker and mailer/);
  assert.throws(() => build({ ...map, edges: undefined } as unknown as MapInput), /needs an "edges" array/);
});

test('change marks, badges and before-samples cannot be authored', () => {
  const authored = (extra: object, at: 'lanes' | 'nodes') => ({ ...map, [at]: [{ ...map[at][0], ...extra }, ...map[at].slice(1)] }) as MapInput;
  assert.throws(() => build(authored({ delta: 'added' }, 'lanes')), /"delta" at map\.lanes\[0\]/);
  assert.throws(() => build(authored({ badges: ['100% covered'] }, 'nodes')), /"badges" at map\.nodes\[0\]/);
  const step = map.flows![0].messages[0];
  assert.throws(() => build({ ...map, flows: [{ ...map.flows![0], messages: [{ ...step, payload: { request: { type: 'Job', sample: { id: 1 }, before: { id: 0 } } } }] }] }), /"before" at/);
  const column = { ...map.dataModel!.tables[0].columns[0], previousType: 'int' };
  assert.throws(() => build({ ...map, dataModel: { ...map.dataModel!, tables: [{ ...map.dataModel!.tables[0], columns: [column] }] } }), /"previousType" at/);
  assert.doesNotThrow(() => build({ ...map, flows: [{ ...map.flows![0], messages: [{ ...step, payload: { request: { type: 'Job', sample: { delta: 1, before: 2 } } } }] }] }), 'sample traffic may use any key');
});

test('a table column must appear in the cited schema lines', () => {
  const tables = [{ ...map.dataModel!.tables[0], columns: [{ name: 'tenant_id', type: 'uuid' }] }];
  assert.throws(() => build({ ...map, dataModel: { ...map.dataModel!, tables } }), /Column tenant_id of jobs is absent from its cited lines/);
});

test('unified diff hunks become head-side line ranges and base-side erased ranges', () => {
  const diff = ['diff --git a/lib/worker.ts b/lib/worker.ts', 'index 1..2 100644', '--- a/lib/worker.ts', '+++ b/lib/worker.ts', '@@ -2 +2,2 @@', '-old', '+new', '+++ b/lib/decoy.ts', '--- a/lib/decoy.ts', '@@ -9,0 +11 @@', '+x', '@@ -20,3 +21,0 @@', '-gone',
    'diff --git a/my dir/sp ace.ts b/my dir/sp ace.ts', '--- a/my dir/sp ace.ts\t', '+++ b/my dir/sp ace.ts\t', '@@ -0,0 +1 @@', '+x',
    'diff --git a/lib/gone.ts b/lib/gone.ts', 'deleted file mode 100644', '--- a/lib/gone.ts', '+++ /dev/null', '@@ -1,2 +0,0 @@', '-x', '-y',
    'diff --git a/lib/new.ts b/lib/new.ts', 'new file mode 100644', '--- /dev/null', '+++ b/lib/new.ts', '@@ -0,0 +1,2 @@', '+x', '+y', ''].join('\n');
  assert.deepEqual(parseHunks(diff), {
    changed: { 'lib/worker.ts': [[2, 3, 'rewritten'], [11, 11, 'inserted'], [21, 22, 'deleted']], 'my dir/sp ace.ts': [[1, 1, 'inserted']], 'lib/gone.ts': [], 'lib/new.ts': [[1, 2, 'inserted']] },
    erased: { 'lib/worker.ts': [[2, 2], [20, 22]], 'my dir/sp ace.ts': [], 'lib/gone.ts': [[1, 2]], 'lib/new.ts': [] },
  });
  assert.deepEqual(parseHunks('diff --git a/__proto__ b/__proto__\n--- a/__proto__\n+++ b/__proto__\n@@ -1 +1 @@\n-a\n+b\n').changed, Object.fromEntries([['__proto__', [[1, 1, 'rewritten']]]]));
});

test('a base ref marks added, modified and removed elements from the diff and base citations', () => {
  const withRemoved: MapInput = { ...map,
    nodes: [...map.nodes, { id: 'legacy', label: 'Legacy sender', kind: 'function', lane: 'lib', removed: true, files: [{ path: 'lib/legacy.ts' }] }, { id: 'island', label: 'Island', kind: 'external', lane: 'ext', files: [] }],
    edges: [...map.edges, { id: 'queue-legacy', from: 'queue', to: 'legacy', kind: 'call', removed: true, files: [{ path: 'lib/legacy.ts', startLine: 2 }] }] };
  const result = build(withRemoved, base);
  assert.deepEqual(deltas(result.doc.nodes), { routes: 'modified', queue: 'unchanged', worker: 'added', mailer: 'added', legacy: 'removed', island: 'unchanged' });
  assert.deepEqual(deltas(result.doc.edges), { 'routes-queue': 'added', 'worker-mailer': 'added', 'queue-legacy': 'removed' });
  assert.deepEqual([result.doc.flows[0].delta, result.doc.dataModel!.tables[0].delta, result.doc.dataModel!.tables[0].columns[0].delta], ['added', 'unchanged', 'unchanged']);
  assert.deepEqual(result.base, { ref: 'main', sha: 'f'.repeat(40) });
  assert.deepEqual([Object.keys(result.basis), Object.keys(result.signals).includes('legacy')], [['routes-queue', 'worker-mailer'], false], 'removed elements carry no evidence state and no measurements');
  assert.throws(() => build(withRemoved), /legacy is marked removed but no base ref/);
  assert.throws(() => build({ ...withRemoved, edges: [...map.edges, { ...withRemoved.edges[2], files: [{ path: 'lib/legacy.ts', startLine: 9 }] }] }, base), /Invalid base citation: lib\/legacy.ts:9/);
});

test('a rewritten line or a deletion inside the cited range reads as modified, never added', () => {
  assert.equal(build(map, { ...base, changed: { 'app/routes.ts': [[2, 2, 'rewritten']] } }).doc.edges[0].delta, 'modified');
  const cut = build(map, { ...base, changed: { 'lib/schema.ts': [[3, 4, 'deleted']] } }).doc.dataModel!;
  assert.deepEqual([cut.tables[0].delta, cut.tables[0].columns[1].delta], ['modified', 'unchanged']);
  const grown = build({ ...map, dataModel: { ...map.dataModel!, relations: [{ id: 'self', from: { table: 'jobs', column: 'payload' }, to: { table: 'jobs', column: 'id' } }] } }, { ...base, changed: { 'lib/schema.ts': [[4, 4, 'inserted']] } }).doc.dataModel!;
  assert.deepEqual([grown.tables[0].delta, deltas(grown.tables[0].columns.map(column => ({ id: column.name, delta: column.delta }))), grown.relations[0].delta], ['modified', { id: 'unchanged', payload: 'added' }, 'added']);
});

test('a removal must be backed by erased base lines, and prototype names are not citations', () => {
  const live = { ...map.edges[0], removed: true };
  const diff: Diff = { ...base, baseLines: { 'app/routes.ts': 2 }, erased: {} };
  assert.throws(() => build({ ...map, edges: [live, map.edges[1]] }, diff), /routes-queue is marked removed but the change erased none of its cited base lines/);
  assert.doesNotThrow(() => build({ ...map, edges: [live, map.edges[1]] }, { ...diff, erased: { 'app/routes.ts': [[2, 2]] } }));
  for (const path of ['constructor', 'toString', '__proto__']) assert.throws(() => build({ ...map, edges: [{ ...live, files: [{ path, startLine: 1 }] }, map.edges[1]] }, diff), /Invalid base citation/);
  const flow = { ...map.flows![0], messages: [{ ...map.flows![0].messages[0], removed: true }] };
  assert.equal(build({ ...map, flows: [flow] }, { ...diff, erased: { 'app/routes.ts': [[2, 2]] } }).doc.flows[0].delta, 'removed');
});

test('every lens renders to a script-free image with geometry for each drawn element', () => {
  const views = renderViews(build().doc);
  assert.deepEqual(Object.keys(views.architecture.atlas.nodes).sort(), ['mailer', 'queue', 'routes', 'worker']);
  assert.ok(views.architecture.atlas.routes['routes-queue'].path.startsWith('M'));
  assert.deepEqual(Object.keys(views.flows.intake.atlas.messages.intake), ['enqueue']);
  assert.deepEqual(Object.keys(views.dataModel!.atlas.tables), ['jobs']);
  for (const view of [views.architecture, views.flows.intake, views.dataModel!]) for (const svg of [view.dark, view.light]) assert.ok(svg.startsWith('<svg') && !svg.includes('<script'));
});

test('audited source that quotes the template slots is embedded as data and never substituted', () => {
  mkdirSync('.agents/screenshots/fixtures', { recursive: true });
  const output = mkdtempSync(resolve('.agents/screenshots/fixtures/map-slots-'));
  const quoting = file('lib/quoting.ts', '/* FILE_INDEX */ /* MAP_VIEWS */ /* REPORT_JS */ /* REPORT_DATA */');
  const audited = { ...report, files: [...files, quoting] };
  render({ ...audited, map: buildMap(map, audited) }, output);
  const html = readFileSync(resolve(output, 'index.html'), 'utf8');
  const slot = (id: string) => JSON.parse(html.match(new RegExp(`<script type="application/json" id="${id}">([\\s\\S]*?)</script>`))![1]);
  assert.equal(slot('report-data').files.at(-1).source, quoting.source);
  assert.deepEqual(Object.keys(slot('map-views')), ['architecture', 'flows', 'dataModel']);
  assert.equal(slot('file-index').length, audited.files.length);
});

test('a real base ref is compared from a subdirectory root, with spaced paths and hostile git config', () => {
  mkdirSync('.agents/screenshots/fixtures', { recursive: true });
  const repo = mkdtempSync(resolve('.agents/screenshots/fixtures/map-git-')), root = resolve(repo, 'pkg');
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', ...args], { encoding: 'utf8' });
  const write = (path: string, source: string) => { mkdirSync(resolve(root, path, '..'), { recursive: true }); writeFileSync(resolve(root, path), source); return source; };
  git('init', '-q', '-b', 'main');
  git('config', 'diff.noprefix', 'true'); git('config', 'diff.interHunkContext', '10');
  write('my dir/sp ace.ts', 'export const a = 1;\nexport const b = 2;\nexport const c = 3;\n'); write('gone.ts', 'export const old = 1;\n\n');
  git('add', '-A'); git('commit', '-q', '-m', 'base'); git('branch', 'base');
  const spaced = write('my dir/sp ace.ts', 'export const a = 1;\nexport const fresh = 9;\nexport const b = 2;\nexport const c = 4;\n');
  const added = write('new.ts', "import { fresh } from './my dir/sp ace.ts';\nexport const use = fresh;\n");
  git('rm', '-q', 'pkg/gone.ts'); git('add', '-A'); git('commit', '-q', '-m', 'head');
  const sources = [file('my dir/sp ace.ts', spaced), file('new.ts', added)];
  const audit: Report = { ...report, root, commit: git('rev-parse', 'HEAD').trim(), files: sources, sourceDigest: digest('real') };
  const input: MapInput = { sourceDigest: audit.sourceDigest, title: 'Real diff', limitations: [], lanes: [{ id: 'l', label: 'Lane' }],
    nodes: [{ id: 'spaced', label: 'Spaced', kind: 'module', lane: 'l', files: [{ path: 'my dir/sp ace.ts' }] }, { id: 'new', label: 'New', kind: 'module', lane: 'l', files: [{ path: 'new.ts' }] }, { id: 'gone', label: 'Gone', kind: 'module', lane: 'l', removed: true, files: [{ path: 'gone.ts', startLine: 2 }] }],
    edges: [{ id: 'inserted', from: 'new', to: 'spaced', kind: 'call', files: [{ path: 'my dir/sp ace.ts', startLine: 2 }] }, { id: 'rewritten', from: 'new', to: 'spaced', kind: 'data', files: [{ path: 'my dir/sp ace.ts', startLine: 4 }] }, { id: 'steady', from: 'new', to: 'spaced', kind: 'other', files: [{ path: 'my dir/sp ace.ts', startLine: 3 }] }] };
  writeFileSync(resolve(root, 'map.json'), JSON.stringify(input));
  const compared = loadMap({ root, map: 'map.json', mapBase: 'base' }, audit)!;
  assert.deepEqual(deltas(compared.doc.nodes), { spaced: 'modified', new: 'added', gone: 'removed' });
  assert.deepEqual(deltas(compared.doc.edges), { inserted: 'added', rewritten: 'modified', steady: 'unchanged' });
  assert.equal(loadMap({ root, map: 'absent.json' }, audit), null);
  assert.throws(() => loadMap({ root, map: 'map.json', mapBase: 'no-such-ref' }, audit), /gone is marked removed but no base ref/, 'a removal cannot be checked without its base');
  writeFileSync(resolve(root, 'live.json'), JSON.stringify({ ...input, nodes: input.nodes.slice(0, 2) }));
  const unbased = loadMap({ root, map: 'live.json', mapBase: 'no-such-ref' }, audit)!;
  assert.deepEqual([unbased.base, deltas(unbased.doc.nodes)], [null, { spaced: 'unchanged', new: 'unchanged' }]);
  assert.match(unbased.limitations.at(-1)!, /Base ref no-such-ref could not be compared/);
});
