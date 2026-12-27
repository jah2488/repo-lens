import test from 'node:test';
import assert from 'node:assert/strict';
import { validateReview, parseChurn, verifyEvidence } from '../scripts/collect.mts';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { captureCommand } from '../scripts/run.mts';

test('churn counts touches and changed lines separately', () => {
  const result = parseChurn('@commit\u0000\n3\t2\tlib/a.ts\u0000@commit\u0000\n4\t0\tlib/a.ts\u0000-\t-\timage.png\u0000');
  assert.deepEqual(result['lib/a.ts'], { commits: 2, added: 7, deleted: 2 });
});

test('modified analyzer logs are rejected instead of silently changing a report', async () => {
  mkdirSync('.agents/screenshots/fixtures', { recursive: true });
  const root = mkdtempSync(resolve('.agents/screenshots/fixtures/evidence-'));
  const run = await captureCommand({ id: 'analyzer', argv: [process.execPath, '-e', 'console.log("original")'], note: 'fixture' }, root, root);
  writeFileSync(resolve(root, run.log), 'tampered');
  assert.throws(() => verifyEvidence([run], root), /hash mismatch/);
});

test('agent findings must match this snapshot and cite existing source lines', () => {
  const review = { sourceDigest: 'abc', reviewedAt: '2026-11-06', scope: 'fixture', limitations: [], principles: [], patterns: [], tests: [], checklist: [] };
  assert.throws(() => validateReview(review, { expectedDigest: 'different', files: [], tests: [] }), /snapshot/);
  assert.throws(() => validateReview({ ...review, patterns: [{ id: 'P1', title: 'Repeated drift', severity: 'medium', principle: 'duplication', observation: 'observed', consequence: 'drift', recommendation: 'share', confidence: 'verified', evidence: [{ path: 'missing.ts', line: 1 }], counterevidence: 'none', verification: 'read' }] }, { expectedDigest: 'abc', files: [], tests: [] }), /source/);
});
