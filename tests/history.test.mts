import test from 'node:test';
import assert from 'node:assert/strict';
import { selectSamples, pilotSamples, summarizeHistory, compareFiles, trendSegments, metricDelta } from '../scripts/history-core.mts';
import { buildFileIndex } from '../scripts/insights.mts';
import type { AuditConfig, Report } from '../scripts/model.mts';
import { createHistoryTask, taskMarkdown } from '../scripts/tasks.mts';

const commits = [
  { commit: 'c', committedAt: '2026-11-08T10:00:00Z' },
  { commit: 'b', committedAt: '2026-11-02T10:00:00Z' },
  { commit: 'a', committedAt: '2026-10-29T10:00:00Z' },
];
const config: AuditConfig = { name: 'Fixture', root: '/fixture', output: '/reports/one', source: ['src/**'], tests: ['test/**'], commands: [{ id: 'coverage', argv: ['node', '--test'], note: '' }], scope: 'Fixture source', limitations: [], sampleSeed: 'history', churnDays: 30, coverage: { run: 'coverage', path: 'coverage/lcov.info', format: 'lcov' } };
const report: Report = { schemaVersion: 1, name: 'Fixture', root: '/fixture', generatedAt: '2026-11-09T00:00:00Z', commit: 'a', branch: 'detached', dirty: '', sourceDigest: 'digest', scope: 'Fixture source', limitations: [], files: [
  { path: 'src/a.ts', sha256: 'hash-a', source: 'function f() {}', role: 'source', mutation: null, coverage: { path: 'src/a.ts', lines: { '1': 1, '2': 0 }, metrics: { lines: { total: 2, covered: 1 }, branches: null, functions: null } }, functions: [{ name: 'f', line: 1, endLine: 1, complexity: 3, cognitive: 2, nloc: 1, parameters: 0, tokens: 5 }], churn: { commits: 2, added: 4, deleted: 1 } },
  { path: 'src/b.ts', sha256: 'hash-b', source: 'const b = 1', role: 'source', mutation: null, coverage: null, functions: [], churn: { commits: 0, added: 0, deleted: 0 } },
], tests: [], samples: [], sampleSeed: '', clones: [], staticFindings: [], churnSince: '', review: null, runs: [{ id: 'coverage', command: ['node', '--test'], status: 'passed', exitCode: 0, startedAt: '', finishedAt: '', note: 'Fixture', log: 'evidence/coverage.log', logSha256: 'a'.repeat(64), artifacts: [] }], tools: [{ name: 'ESLint + SonarJS', version: '1', status: 'measured', detail: '' }, { name: 'Git churn', version: '1', status: 'measured', detail: '' }, { name: 'jscpd', version: '1', status: 'failed', detail: '' }] };
const summary = (input = report, policies: Record<string, string> = {}) => summarizeHistory(input, config, { id: input.commit, committedAt: '2026-10-29T10:00:00Z', sampledAt: '2026-10-30T23:59:59.999Z', reportDirectory: '/reports/one', reportHref: 'runs/one/index.html', elapsedMs: 123, policies });

test('weekly sampling preserves prehistory gaps, deduplicates commits and includes the requested end', () => {
  const samples = selectSamples(commits, { from: '2026-10-21', to: '2026-11-09', stepDays: 7 });
  assert.deepEqual(samples.map(sample => sample.commit), [null, null, 'b', 'c']);
  assert.equal(samples.at(-1)?.sampledAt, '2026-11-09T23:59:59.999Z');
  const dense = selectSamples(commits, { from: '2026-10-29', to: '2026-11-09', stepDays: 1 });
  assert.deepEqual(dense.filter(sample => sample.commit).map(sample => sample.commit), ['a', 'b', 'c']);
  assert.equal(selectSamples([commits[2]], { from: '2026-10-29', to: '2026-11-09', stepDays: 7 }).at(-1)?.sampledAt, '2026-11-09T23:59:59.999Z');
  assert.throws(() => selectSamples(commits, { from: '2026-11-09', to: '2026-10-29', stepDays: 7 }), /range/i);
  assert.throws(() => selectSamples(commits, { from: '2026-10-29', to: '2026-11-09', stepDays: 0 }), /cadence/i);
  assert.throws(() => selectSamples(commits, { from: '2026-02-31', to: '2026-11-09', stepDays: 7 }), /date/i);
});

test('pilot uses oldest, middle and newest available revisions without inventing old commits', () => {
  const samples = selectSamples(commits, { from: '2026-10-21', to: '2026-11-09', stepDays: 1 });
  assert.deepEqual(pilotSamples(samples).filter(sample => sample.commit).map(sample => sample.commit), ['a', 'b', 'c']);
  assert.equal(pilotSamples(samples).filter(sample => !sample.commit).length, samples.filter(sample => !sample.commit).length);
});

test('summaries retain coverage denominators and distinguish missing analyzers from measured zero', () => {
  const point = summary();
  assert.deepEqual(point.coverage, { covered: 1, total: 2, measuredFiles: 1, sourceFiles: 2 });
  assert.equal(point.metrics.coverage.value, 50);
  assert.equal(point.metrics.unmeasured.value, 1);
  assert.equal(point.metrics.cyclomatic.value, 3);
  assert.equal(point.metrics.clones.state, 'unmeasured');
  assert.equal(point.metrics.clones.value, null);
  assert.equal(point.metrics.diagnostics.value, null);
  const measured = summary({ ...report, tools: [...report.tools.filter(tool => tool.name !== 'jscpd'), { name: 'jscpd', version: '1', status: 'passed', detail: '' }] });
  assert.equal(measured.metrics.clones.value, 0);
});

test('unknown clone scan scope stays unknown in history, deltas and exported comparison tasks', () => {
  const input = { ...report, tools: [{ name: 'jscpd', version: '5.4.2', status: 'passed', detail: '', family: 'duplication' as const }] };
  const point = summary(input);
  assert.equal(point.metrics.clones.value, 0, 'aggregate observed pairs retain their own units');
  for (const file of point.files) {
    assert.equal(file.metrics.clones.value, null);
    assert.equal(file.metrics.clones.state, 'partial');
    assert.equal(metricDelta(file.metrics.clones, file.metrics.clones).value, null);
  }
  const task = createHistoryTask({ before: point, after: point }, 'src/b.ts', 'investigate');
  assert.match(taskMarkdown(task), /Evidence partial \/ partial/);
});

test('history file diagnostics respect declared scope and partial contributing producers', () => {
  const staticConfig: AuditConfig = { ...config, staticAnalysis: [{ run: 'lint', format: 'sarif', scope: ['src/a.ts'] }, { run: 'partial', format: 'sarif', scope: ['src/b.ts'] }] };
  const input = { ...report, tools: [
    { name: 'lint', version: 'fixture', status: 'passed', detail: '', family: 'static' as const, paths: ['src/a.ts'] },
    { name: 'partial', version: 'fixture', status: 'failed', detail: '', family: 'static' as const, paths: ['src/b.ts'] },
  ], staticFindings: [{ tool: 'lint', runId: 'partial', rule: 'x', severity: 'warning', message: 'partial observation', locations: [{ path: 'src/a.ts', line: 1 }] }] };
  const point = summarizeHistory(input, staticConfig, summary());
  const index = buildFileIndex(input);
  for (const file of point.files) {
    const row = index.find(row => row.path === file.path)!;
    assert.equal(file.metrics.diagnostics.value, row.diagnostics);
    assert.equal(file.metrics.diagnostics.state, row.diagnosticsState);
    assert.equal(metricDelta(file.metrics.diagnostics, file.metrics.diagnostics).value, null);
  }
});

test('historical clone pairs and Flay groups retain separate units', () => {
  const input: Report = { ...report, files: [{ ...report.files[0], path: 'src/a.rb' }], clones: [{ first: { path: 'src/a.rb', line: 1 }, second: { path: 'src/a.rb', line: 2 }, lines: 1, tokens: 1 }], ruby: { flogVersion: 'fixture', flayVersion: 'fixture', unlocatedMethods: 0, flog: [], flay: [1, 2].map(mass => ({ mass, name: 'group', locations: [{ path: 'src/a.rb', line: 1 }] })) }, tools: ['jscpd', 'Flay'].map(name => ({ name, version: 'fixture', status: 'measured', detail: '', family: 'duplication', paths: ['src/a.rb'] })) };
  const point = summary(input);
  assert.equal(point.files[0].metrics.clones.value, 1);
  assert.equal(point.files[0].metrics.flay.value, 2);
  assert.equal(buildFileIndex(input)[0].clones, 3);
  const mixed = {...input,clones:[],ruby:{...input.ruby!,flay:[]},
    tools:input.tools.map(tool=>tool.name==='jscpd'?{...tool,status:'failed'}:tool)};
  const [row] = buildFileIndex(mixed);
  assert.equal(row.clones,null);
  assert.equal(row.clonesState,'partial');
  assert.ok(!row.signals.some(signal=>signal.key==='clones'));
});

test('failed coverage remains partial and cannot produce a numerical improvement', () => {
  const before = summary();
  const after = summary({ ...report, commit: 'b', runs: [{ ...report.runs[0], status: 'failed', exitCode: 1 }] });
  assert.equal(after.metrics.coverage.state, 'partial');
  assert.equal(after.metrics.coverage.value, 50);
  const row = compareFiles(before, after).find(file => file.path === 'src/a.ts')!;
  assert.equal(row.deltas.coverage.value, null);
  assert.match(row.deltas.coverage.reason, /partial/i);
});

test('policy changes break comparisons and trend segments, while absent files remain additions/deletions', () => {
  const before = summary();
  const after = summary({ ...report, commit: 'b', files: [report.files[0], { ...report.files[1], path: 'src/new.ts' }] }, { coverage: 'new include rule' });
  const rows = compareFiles(before, after);
  assert.match(rows.find(row => row.path === 'src/a.ts')!.deltas.coverage.reason, /policy/i);
  assert.equal(rows.find(row => row.path === 'src/b.ts')!.change, 'removed');
  assert.equal(rows.find(row => row.path === 'src/new.ts')!.change, 'added');
  assert.deepEqual(trendSegments([before, null, after], 'coverage'), [[0], [2]]);
  assert.deepEqual(trendSegments([before, after], 'coverage'), [[0], [1]]);
});

test('changed analyzer arguments prevent diagnostic comparisons', () => {
  const staticReport = { ...report, tools: [...report.tools, { name: 'lint', version: 'repo', status: 'passed', detail: '', family: 'static' as const, paths: report.files.map(file => file.path) }] };
  const staticConfig: AuditConfig = { ...config, commands: [{ id: 'lint', argv: ['lint', '--rules', 'a'], note: '' }], staticAnalysis: [{ run: 'lint', format: 'sarif' }] };
  const identity = { id: 'a', committedAt: '2026-10-29T10:00:00Z', sampledAt: '2026-10-30T23:59:59.999Z', reportDirectory: '/reports/one', reportHref: 'runs/one/index.html', elapsedMs: 1, policies: {} };
  const a = summarizeHistory(staticReport, staticConfig, identity);
  const b = summarizeHistory(staticReport, { ...staticConfig, commands: [{ ...staticConfig.commands[0], argv: ['lint', '--rules', 'b'] }] }, identity);
  assert.match(compareFiles(a, b)[0].deltas.diagnostics.reason, /policy/i);
});

test('a missing language producer makes aggregate complexity partial while measured file evidence remains usable', () => {
  const point = summary({ ...report, files: [report.files[0], { ...report.files[1], path: 'src/b.py' }], tools: [...report.tools, { name: 'Lizard', version: 'unavailable', status: 'unmeasured', detail: '' }] });
  assert.equal(point.metrics.cyclomatic.state, 'partial');
  assert.equal(point.files[0].metrics.cyclomatic.state, 'measured');
  assert.equal(point.metrics.cognitive.state, 'measured', 'Cognitive does not depend on the Python producer');
});

test('history task includes both snapshots, scope limits and a pending checklist without claiming a defect', () => {
  const before = summary();
  const after = summary({ ...report, commit: 'b', sourceDigest: 'digest-b' });
  const task = createHistoryTask({ before, after }, 'src/a.ts', 'investigate');
  const text = taskMarkdown(task);
  for (const value of ['digest-b', 'hash-a', '/reports/one/report.json', 'Awaiting verification', 'Measurement change does not establish a defect']) assert.ok(text.includes(value), value);
  assert.ok(task.checks.every(check => check.status === 'pending'));
  assert.throws(() => createHistoryTask({ before, after }, 'src/a.ts', 'fix'), /reproduced/i);
  assert.throws(() => createHistoryTask({ before, after }, 'src/unknown.ts', 'investigate'), /absent/i);
});

test('history keeps incomplete diagnostic totals unmeasured or partial',() => {
  const tool = {name:'scan',family:'static' as const,version:'fixture',status:'passed',detail:''};
  const staticConfig:AuditConfig = {...config,staticAnalysis:[{run:'scan',format:'sarif'},{run:'scan',format:'sarif'}]};
  const tools = [tool,{...tool,status:'failed'}],diagnostic = {tool:'scan',runId:'scan',rule:'R',severity:'error',message:'fixture',locations:[]};
  const metrics = (staticFindings:Report['staticFindings']) => summarizeHistory({...report,tools,staticFindings},staticConfig,summary()).metrics.diagnostics;
  const empty = metrics([]),observed = metrics([diagnostic]);
  assert.deepEqual([empty.value,empty.state],[null,'unmeasured']);
  assert.deepEqual([observed.value,observed.state],[1,'partial']);
});
