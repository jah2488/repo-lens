import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHistory } from '../scripts/provenance-core.mts';
import { auditSeries, auditTrend } from '../scripts/audits.mts';
import * as health from '../scripts/health-core.mts';
import type { AuditRecord } from '../scripts/model.mts';

const day = 86400;
const commit = (sha: string, at: number, ...paths: string[]) => `origin:${sha.repeat(40)}\0${at}\0A <a@test>\0A <a@test>\0\0` + paths.map(path => `\n1\t0\t${path}\0`).join('');

test('folder weeks count distinct commits across descendants and pairs count repeated joint edits', () => {
  const a = 'app/lib/a.ts', b = 'test/a.test.ts', c = 'app/c.ts', excluded = 'outside.txt';
  const raw = commit('a', day, a, b, c, excluded) + commit('b', 9 * day, b, a, excluded)
    + commit('c', 10 * day, a, c) + commit('d', 11 * day, b, a);
  const result = parseHistory(raw, {}, { end: 14 * day * 1000, weeks: 2, scope: new Set([a, b, c, 'idle/new.ts']) });
  assert.deepEqual(result.activity!.folders, { app: [1, 3], 'app/lib': [1, 3], test: [1, 2], idle: [0, 0] });
  assert.deepEqual(health.frequentPairs(result.activity!.editGroups, '', 100), {
    total: 2, pairs: [{ first: a, second: b, commits: 3 }, { first: c, second: a, commits: 2 }],
  });
});

test('two wide commits retain every pair in a compact report and allow a late path to be found', () => {
  const paths = Array.from({ length: 1000 }, (_, i) => `src/file-${i}.ts`);
  const raw = commit('a', day, ...paths) + commit('b', 2 * day, ...paths);
  const { activity } = parseHistory(raw, {}, { end: 3 * day * 1000, weeks: 1, scope: new Set(paths) });
  assert.ok(JSON.stringify(activity).length < 100_000, 'two bulk edits should fit within 100 KB');
  assert.equal(health.frequentPairs(activity!.editGroups, '', 10).total, 499500);
  const filtered = health.frequentPairs(activity!.editGroups, 'File-999.', 10);
  assert.equal(filtered.total, 999);
  assert.equal(filtered.pairs.length, 10);
  assert.ok(filtered.pairs.every(pair => [pair.first, pair.second].includes('src/file-999.ts') && pair.commits === 2));
});

test('path filters and display limits preserve the ranking from individual commit memberships', () => {
  const edits = [
    ['app/a', 'app/b', 'test/a', 'test/b'], ['app/a', 'app/b', 'test/a', 'test/b'],
    ['app/a', 'app/b', 'docs/x'], ['test/a', 'test/b', 'docs/x'], ['app/a', 'test/a', 'docs/x'],
  ];
  const scope = new Set(edits.flat());
  const raw = edits.map((paths, i) => commit(String(i), day, ...paths)).join('');
  const groups = parseHistory(raw, {}, { end: day * 1000, weeks: 1, scope }).activity!.editGroups;
  for (const filter of ['', 'app/', 'test/b', 'docs', 'missing']) {
    const expected = [...scope].flatMap(first => [...scope].filter(second => first < second).map(second => ({
      first, second, commits: edits.filter(paths => paths.includes(first) && paths.includes(second)).length,
    }))).filter(pair => pair.commits >= 2 && [pair.first, pair.second].some(path => path.includes(filter)));
    const all = health.frequentPairs(groups, filter, 100);
    assert.deepEqual(new Set(all.pairs), new Set(expected));
    assert.deepEqual(all.pairs.map(pair => pair.commits), expected.map(pair => pair.commits).sort((a, b) => b - a));
    assert.deepEqual(health.frequentPairs(groups, filter, 2), { total: expected.length, pairs: all.pairs.slice(0, 2) });
  }
});

test('commits land in weekly buckets, oldest week first, and the buckets sum to the commit count', () => {
  const since = 1_000_000, weeks = 3;
  const raw = commit('a', since + day, 'lib/a.ts') + commit('b', since + 8 * day, 'lib/a.ts', 'lib/b.ts') + commit('c', since + 20 * day, 'lib/a.ts') + commit('d', since + 21 * day, 'lib/a.ts');
  const { weekly, churn } = parseHistory(raw, {}, { end: (since + 21 * day) * 1000, weeks });
  assert.deepEqual(weekly, { 'lib/a.ts': [1, 1, 2], 'lib/b.ts': [0, 1, 0] });
  assert.equal(weekly['lib/a.ts'].reduce((a, b) => a + b), churn['lib/a.ts'].commits);
});

test('weeks count back from the end of the window, so the newest week is a full week', () => {
  const end = 1_000_000 + 30 * day;
  const raw = commit('a', end - 3 * day, 'lib/a.ts') + commit('b', end - 8 * day, 'lib/a.ts') + commit('c', end - 30 * day, 'lib/a.ts');
  assert.deepEqual(parseHistory(raw, {}, { end: end * 1000, weeks: 5 }).weekly, { 'lib/a.ts': [1, 0, 0, 1, 1] });
});

test('re-collecting an older audit ends the series at that audit, so later findings never read as cleared', () => {
  const log = [record('1', { findings: [finding('f1', 'high')] }), record('2', { findings: [finding('f2', 'low')] }), record('3', { findings: [finding('f3', 'low')] })];
  assert.deepEqual(auditSeries(log, log[0]).map(r => r.sourceDigest), ['1']);
  assert.deepEqual(auditSeries(log, log[1]).map(r => r.sourceDigest), ['1', '2']);
  assert.deepEqual(auditSeries(log, record('4', {})).map(r => r.sourceDigest), ['1', '2', '3', '4']);
  assert.deepEqual(auditTrend(auditSeries(log, log[0])).cleared, []);
});

test('without a window no weekly counts are reported', () => {
  assert.deepEqual(parseHistory(commit('a', 5, 'lib/a.ts')).weekly, {});
});

const finding = (fingerprint: string, severity: 'high' | 'medium' | 'low') => ({ fingerprint, computed: fingerprint, id: 'P1', title: fingerprint, severity, state: 'measured' as const });
const record = (digest: string, fields: Partial<AuditRecord>): AuditRecord => ({ sourceDigest: digest, commit: digest, generatedAt: `2026-01-0${digest}T00:00:00.000Z`, findings: null, ...fields });

test('the trend lists one point per audit, oldest first, and never fills a missing measurement', () => {
  const trend = auditTrend([
    record('1', { files: [{ path: 'a', sha256: 'x', lines: { covered: 5, total: 10 }, complexity: 9, shortlisted: true }, { path: 'b', sha256: 'y', lines: null, complexity: null }], findings: [finding('f1', 'high'), finding('f2', 'low')] }),
    record('2', { files: [{ path: 'a', sha256: 'x', lines: null, complexity: null }] }),
    record('3', { files: [{ path: 'a', sha256: 'z', lines: { covered: 8, total: 10 }, complexity: 4, shortlisted: false }], findings: [finding('f2', 'low')] }),
  ]);
  assert.deepEqual(trend.points.map(({ commit, generatedAt, ...rest }) => rest), [
    { coverage: { covered: 5, total: 10 }, peak: 9, shortlisted: 1, findings: { high: 1, medium: 0, low: 1 } },
    { coverage: null, peak: null, shortlisted: null, findings: null },
    { coverage: { covered: 8, total: 10 }, peak: 4, shortlisted: 0, findings: { high: 0, medium: 0, low: 1 } },
  ]);
  assert.deepEqual(trend.cleared.map(item => item.fingerprint), ['f1']);
});

test('nothing counts as cleared while the latest audit has no review', () => {
  assert.deepEqual(auditTrend([record('1', { findings: [finding('f1', 'high')] }), record('2', {})]).cleared, []);
});
