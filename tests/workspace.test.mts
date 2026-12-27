import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWorkspace, reviewState, recordReview, parseViews } from '../scripts/workspace.mts';

const source = { path: 'lib/a.ts', sha256: 'a'.repeat(64), source: 'one\ntwo\nthree' };
const context = { root: '/repo', commit: 'abc', sourceDigest: 'digest' };
const draft = { start: 1, end: 3, rules: 'Error boundaries', outcome: 'no-findings' as const, notes: 'Traced both callers.' };
test('invalid optional navigation state recovers without affecting review records', () => {
  assert.deepEqual(parseViews(null), {});
  assert.deepEqual(parseViews({ files: {}, other: { controls: {}, scroll: 'bad' } }), {});
  const valid = { files: { controls: { 'index-search': 'lib/' }, scroll: 400, sort: { column: 3, descending: true }, queue: ['lib/a.ts'] } };
  assert.deepEqual(parseViews(valid), valid);
  assert.deepEqual(parseViews({ files: { controls: {}, scroll: 0, table: { top: 'bad', left: 0 } } }), {});
  assert.deepEqual(parseViews({ files: { controls: {}, scroll: 0, table: { top: -1, left: 0 } } }), {});
  const table = { files: { controls: {}, scroll: 0, table: { top: 100, left: 50 } } };
  assert.deepEqual(parseViews(table), table);
});
test('review scope stays attached to inspected source and never implies tests passed', () => {
  const workspace = { version: 1 as const, root: '/repo', records: [] };
  assert.equal(reviewState(source, workspace.records), 'unreviewed');
  const saved = recordReview(workspace, { report: context, file: source, draft, recordedAt: '2026-11-11T12:00:00Z' });
  assert.equal(workspace.records.length, 0);
  assert.equal(reviewState(source, saved.records), 'reviewed');
  assert.equal(reviewState({ ...source, sha256: 'b'.repeat(64) }, saved.records), 'stale');
  assert.equal(reviewState(source, recordReview(workspace, { report: context, file: source, draft: { ...draft, end: 2 }, recordedAt: '2026-11-11T12:00:00Z' }).records), 'partial');
  assert.equal(reviewState(source, recordReview(saved, { report: context, file: source, draft: { ...draft, start: 2, outcome: 'findings' }, recordedAt: '2026-11-11T12:01:00Z' }).records), 'findings');
  assert.deepEqual(parseWorkspace(JSON.parse(JSON.stringify(saved)), '/repo'), saved);
});
test('invalid scope and foreign imports cannot create a reviewed file', () => {
  const workspace = { version: 1 as const, root: '/repo', records: [] };
  for (const invalid of [{ start: 0 }, { end: 4 }, { start: 2.5 }, { rules: '' }, { notes: '' }]) {
    assert.throws(() => recordReview(workspace, { report: context, file: source, draft: { ...draft, ...invalid }, recordedAt: '2026-11-11T12:00:00Z' }));
  }
  const saved = recordReview(workspace, { report: context, file: source, draft, recordedAt: '2026-11-11T12:00:00Z' });
  assert.throws(() => parseWorkspace(saved, '/another-repo'));
  assert.throws(() => parseWorkspace({ ...saved, records: [{ ...saved.records[0], outcome: 'passed' }] }, '/repo'));
  assert.equal(reviewState({ ...source, path: 'lib/b.ts' }, saved.records), 'unreviewed');
});
