import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFileIndex } from '../scripts/insights.mts';
import type { Report, SourceFile, Finding } from '../scripts/model.mts';

const file = (path: string, complexity = 1): SourceFile => ({ path, role: 'source', source: '', sha256: '', mutation: null, coverage: null, churn: { commits: complexity, added: 0, deleted: 0 }, functions: [{ name: 'f', line: 1, endLine: 1, complexity, cognitive: complexity, tokens: 1, nloc: 1, parameters: 0 }] });
const fixture = (files: SourceFile[]): Report => ({ schemaVersion: 1, name: 'fixture', generatedAt: '', root: '', commit: '', branch: '', dirty: '', sourceDigest: '', scope: '', limitations: [], files, tests: [], samples: [], sampleSeed: '', runs: [], clones: [], tools: [], churnSince: '', review: null });
const finding: Finding = { id: 'P1', computed: 'fp_000000000001', fingerprint: 'fp_000000000001', title: 'Repeated approach', severity: 'high', principle: 'duplication', observation: '', consequence: '', recommendation: '', confidence: 'hypothesis', evidence: [{ path: 'a.ts', line: 1 }, { path: 'a.ts', line: 2 }, { path: 'outside.ts', line: 4 }], counterevidence: '', verification: '' };

test('file focus includes every referenced path and counts each result once per file', () => {
  const report = { ...fixture([file('a.ts')]), clones: [{ first: { path: 'a.ts', line: 1 }, second: { path: 'a.ts', line: 9 }, lines: 3, tokens: 50 }], staticFindings: [{ tool: 'lint', rule: 'x', severity: 'warning', message: 'x', locations: [{ path: 'a.ts', line: 1 }, { path: 'a.ts', line: 2 }] }], review: { sourceDigest: '', reviewedAt: '', scope: '', limitations: [], principles: [finding], patterns: [], tests: [], checklist: [] }, tests: [{ id: 'test', name: 'x', type: 'unit', path: 'outside.test.ts', line: 1, endLine: 2, classification: '' }] };
  const result = buildFileIndex(report);
  assert.deepEqual(result.map(row => row.path).sort(), ['a.ts', 'outside.test.ts', 'outside.ts']);
  const a = result.find(row => row.path === 'a.ts')!;
  assert.equal(a.clones, 1);
  assert.equal(a.diagnostics, 1);
  assert.equal(a.findings, 1);
  assert.equal(result.find(row => row.path === 'outside.ts')!.sourceAvailable, false);
  assert.equal(a.coverage, null);
});

test('top-decile ranking includes ties, excludes unknowns and combines complexity into one family', () => {
  const files = Array.from({ length: 20 }, (_, i) => file(`${String(i).padStart(2, '0')}.ts`, i < 2 ? 50 : i + 1));
  const result = buildFileIndex(fixture([...files, { ...file('unknown.ts'), functions: [], churn: null }]));
  const highest = result.filter(row => row.highFamilies.length);
  assert.deepEqual(highest.map(row => row.path), ['00.ts', '01.ts']);
  assert.deepEqual(highest[0].highFamilies, ['complexity', 'change']);
  assert.equal(highest[0].signals.find(signal => signal.key === 'cyclomatic')!.population, 20);
  assert.equal(highest[0].signals.find(signal => signal.key === 'cyclomatic')!.rank, 1);
  assert.deepEqual(result.find(row => row.path === 'unknown.ts')!.highFamilies, []);
});

test('zero measurements stay measured and never become elevated signals', () => {
  const result = buildFileIndex(fixture([{ ...file('zero.ts', 0), coverage: { path: 'zero.ts', lines: {}, metrics: { lines: { covered: 0, total: 0 }, branches: null, functions: null } } }]));
  assert.equal(result[0].missed, 0);
  assert.equal(result[0].coverage, null);
  assert.deepEqual(result[0].highFamilies, []);
});

test('absent analyzers produce unknown counts and no ranking population', () => {
  const [row] = buildFileIndex(fixture([file('a.ts')]));
  assert.equal(row.clones, null);
  assert.equal(row.diagnostics, null);
  assert.equal(row.signals.some(signal => ['clones', 'diagnostics'].includes(signal.key)), false);
});

test('completed empty scans retain zero only within the producer scope', () => {
  const report = { ...fixture([file('a.ts'), file('b.rb')]), tools: [
    { name: 'jscpd', version: 'fixture', status: 'passed', detail: '', family: 'duplication' as const, paths: ['a.ts'] },
    { name: 'lint', version: 'fixture', status: 'passed', detail: '', family: 'static' as const, paths: ['a.ts'] },
  ] };
  const rows = buildFileIndex(report);
  assert.equal(rows.find(row => row.path === 'a.ts')!.clones, 0);
  assert.equal(rows.find(row => row.path === 'a.ts')!.diagnostics, 0);
  assert.equal(rows.find(row => row.path === 'b.rb')!.clones, null);
  assert.equal(rows.find(row => row.path === 'b.rb')!.diagnostics, null);
  assert.equal(rows.find(row => row.path === 'a.ts')!.signals.find(signal => signal.key === 'clones')?.population, 1);
});

test('partial scan counts are visible without entering complete measurement ranks', () => {
  const report = { ...fixture([file('a.ts')]), clones: [{ first: { path: 'a.ts', line: 1 }, second: { path: 'a.ts', line: 2 }, lines: 1, tokens: 2 }], tools: [
    { name: 'jscpd', version: 'fixture', status: 'failed', detail: '', family: 'duplication' as const, paths: ['a.ts'] },
  ] };
  const [row] = buildFileIndex(report);
  assert.equal(row.clones, 1);
  assert.equal(row.clonesState, 'partial');
  assert.equal(row.signals.some(signal => signal.key === 'clones'), false);
});

test('Ruby Flay cannot establish a zero for TypeScript', () => {
  const report = { ...fixture([file('a.ts'), file('b.rb')]), ruby: { flogVersion: 'fixture', flayVersion: 'fixture', unlocatedMethods: 0, flog: [], flay: [] }, tools: [{ name: 'Flay', version: 'fixture', status: 'measured', detail: '', family: 'duplication' as const, paths: ['b.rb'] }] };
  const rows = buildFileIndex(report);
  assert.equal(rows.find(row => row.path === 'a.ts')!.clones, null);
  assert.equal(rows.find(row => row.path === 'b.rb')!.clones, 0);
});
