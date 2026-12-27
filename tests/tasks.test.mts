import test from 'node:test';
import assert from 'node:assert/strict';
import { evidenceForFinding, createTask as buildTask, taskMarkdown, verificationStatus, restoreTask } from '../scripts/tasks.mts';
import type { TaskTarget, TaskMode } from '../scripts/tasks.mts';
import type { Finding, Report } from '../scripts/model.mts';

const concern: Finding = { id: 'P1', computed: 'fp_000000000001', fingerprint: 'fp_000000000001', title: 'Pagination may omit inputs', severity: 'high', principle: 'Completeness', confidence: 'verified', observation: 'Fetch stops at a limit.', consequence: 'Consumers may treat partial input as complete.', recommendation: 'Make completeness explicit if the contract requires it.', evidence: [{ path: 'src/a.ts', line: 1 }], counterevidence: 'Caller might enforce its own limit.', verification: 'Source inspected; proposed reproduction was not run.' };
const report: Report = { schemaVersion: 1, name: 'Fixture', generatedAt: '2026-11-08', root: '/fixture', commit: 'abc123', branch: 'main', dirty: '', sourceDigest: 'snapshot-a', scope: 'Fixture source only', limitations: ['Integration requires a disposable database.'], files: [{ path: 'src/a.ts', source: 'function f() { return 1; }', sha256: 'file-hash', role: 'source', mutation: null, coverage: null, churn: null, functions: [{ name: 'f', line: 1, endLine: 1, complexity: 1, nloc: 1, tokens: 6, parameters: 0 }] }], tests: [], samples: [], sampleSeed: '', runs: [{ id: 'repro', command: ['node', '--test', 'repro.test.mts'], startedAt: 'start', finishedAt: 'end', status: 'failed', exitCode: 1, note: 'Assertion shows incomplete input reported complete.', log: 'evidence/repro.log', logSha256: 'a'.repeat(64), artifacts: [] }], clones: [], tools: [], churnSince: '', review: { sourceDigest: 'snapshot-a', reviewedAt: '2026-11-08', scope: 'One function', limitations: ['No mutation check'], principles: [], patterns: [concern], tests: [], checklist: [] } };
const createTask = (input: Report, target: TaskTarget, mode: TaskMode) => buildTask(input, target, { mode, origin: { reportDirectory: '/audit/output' } });

test('legacy verified observations cannot become reproduced defects', () => {
  assert.equal(evidenceForFinding(concern, report.runs).state, 'source-supported');
  assert.equal(evidenceForFinding({ ...concern, confidence: 'hypothesis' }, report.runs).state, 'needs-investigation');
  assert.throws(() => createTask(report, { kind: 'finding', id: 'P1' }, 'fix'), /reproduced defect/i);
});

test('a reproduced defect requires an executed run and its captured evidence', () => {
  const reproduced = { ...concern, assessment: { state: 'reproduced-defect' as const, note: 'Observed output violates the stated contract.', reproduction: { runId: 'repro', artifact: 'evidence/repro.log', expected: 'incomplete', actual: 'complete' } } };
  assert.equal(evidenceForFinding(reproduced, report.runs).state, 'reproduced-defect');
  assert.throws(() => evidenceForFinding(reproduced, []), /reproduction/i);
  assert.throws(() => evidenceForFinding(reproduced, [{ ...report.runs[0], status: 'blocked' }]), /reproduction/i);
  assert.throws(() => evidenceForFinding({ ...reproduced, assessment: { ...reproduced.assessment, reproduction: { ...reproduced.assessment.reproduction, artifact: 'unrelated.log' } } }, report.runs), /reproduction/i);
  const task = createTask({ ...report, review: { ...report.review!, patterns: [reproduced] } }, { kind: 'finding', id: 'P1' }, 'fix');
  assert.match(task.instructions, /failing.*before/i);
  assert.match(taskMarkdown(task), /Expected: incomplete/);
  assert.match(taskMarkdown(task), /Actual: complete/);
  assert.equal(verificationStatus(task), 'Awaiting verification');
});

test('a task export preserves scope, uncertainty, exact anchors and pending verification', () => {
  const task = createTask(report, { kind: 'finding', id: 'P1' }, 'investigate');
  const markdown = taskMarkdown(task);
  for (const text of ['abc123', 'snapshot-a', 'src/a.ts:1', 'file-hash', concern.counterevidence, concern.verification, 'disposable database', 'No mutation check', 'Source-supported concern', 'Awaiting verification']) assert.ok(markdown.includes(text), text);
  assert.match(markdown, /\[ \]/);
  assert.match(markdown, /refut/i);
  assert.equal(markdown, taskMarkdown(createTask(report, { kind: 'finding', id: 'P1' }, 'investigate')));
});

test('checklist clicks without evidence cannot complete verification or change the evidence state', () => {
  const task = createTask(report, { kind: 'finding', id: 'P1' }, 'investigate');
  const uncheckedEvidence = { ...task, checks: task.checks.map(check => ({ ...check, status: 'passed' as const, evidence: '' })) };
  assert.equal(verificationStatus(uncheckedEvidence), 'Awaiting verification');
  assert.doesNotMatch(taskMarkdown(uncheckedEvidence), /\[x\]/);
  const recorded = { ...uncheckedEvidence, checks: uncheckedEvidence.checks.map(check => ({ ...check, evidence: 'node --test repro.test.mts; result recorded in evidence/repro.log at revision abc123' })) };
  assert.equal(verificationStatus(recorded), 'Checks recorded (manual)');
  assert.equal(recorded.assessment.state, 'source-supported');
  assert.match(taskMarkdown(recorded), /not independently verified/i);
});

test('task drafts restore edits only for the same target, snapshot, mode and evidence', () => {
  const original = createTask(report, { kind: 'finding', id: 'P1' }, 'investigate');
  const saved = JSON.stringify({ ...original, title: 'Bounded investigation', instructions: 'Probe the boundary only.' });
  assert.equal(restoreTask(original, saved)?.instructions, 'Probe the boundary only.');
  assert.equal(restoreTask(createTask({ ...report, sourceDigest: 'snapshot-b', review: { ...report.review!, sourceDigest: 'snapshot-b' } }, { kind: 'finding', id: 'P1' }, 'investigate'), saved), null);
  assert.equal(restoreTask(createTask(report, { kind: 'finding', id: 'P1' }, 'regression'), saved), null);
  assert.equal(restoreTask(original, '{broken'), null);
  assert.equal(restoreTask(original, JSON.stringify({ ...original, checks: [] })), null);
  const amended = { ...report, review: { ...report.review!, patterns: [{ ...concern, counterevidence: 'New caller guard found.' }] } };
  assert.equal(restoreTask(createTask(amended, { kind: 'finding', id: 'P1' }, 'investigate'), saved), null);
  assert.equal(verificationStatus({ ...original, checks: original.checks.map(check => ({ ...check, status: 'failed' })) }), 'Verification failed (manual)');
  assert.equal(verificationStatus({ ...original, checks: original.checks.map(check => ({ ...check, status: 'blocked' })) }), 'Verification blocked (manual)');
});

test('file and function tasks expose measurements without inventing defects or related tests', () => {
  const file = createTask(report, { kind: 'file', path: 'src/a.ts' }, 'investigate');
  const fn = createTask(report, { kind: 'function', path: 'src/a.ts', index: 0 }, 'regression');
  assert.equal(fn.assessment.state, 'measured');
  assert.match(taskMarkdown(fn), /Cyclomatic: 1/);
  assert.match(taskMarkdown(file), /Coverage: unmeasured/);
  assert.match(taskMarkdown(file), /Production-to-test mapping is unrecorded/);
  assert.throws(() => createTask(report, { kind: 'function', path: 'src/a.ts', index: 9 }, 'investigate'), /Unknown function/);
});

test('functions sharing a source line retain their own identity and measurements', () => {
  const first = report.files[0].functions![0];
  const sameLine = { ...report, files: [{ ...report.files[0], functions: [first, { ...first, name: 'second', complexity: 9 }] }] };
  const task = createTask(sameLine, { kind: 'function', path: 'src/a.ts', index: 1 }, 'investigate');
  assert.match(task.title, /second/);
  assert.match(taskMarkdown(task), /Cyclomatic: 9/);
});

test('source-mismatched agent findings cannot seed a task', () => {
  assert.throws(() => createTask({ ...report, review: { ...report.review!, sourceDigest: 'other-source' } }, { kind: 'finding', id: 'P1' }, 'investigate'), /snapshot/i);
});

test('exports locate captured evidence independently of the source directory', () => {
  const markdown = taskMarkdown(createTask(report, { kind: 'finding', id: 'P1' }, 'investigate'));
  assert.match(markdown, /\/audit\/output\/evidence\/repro.log/);
  assert.match(markdown, /\/audit\/output\/report.json/);
  assert.ok(markdown.includes(report.runs[0].logSha256));
});

test('changed run evidence invalidates saved task checks even with unchanged source', () => {
  const original = createTask(report, { kind: 'finding', id: 'P1' }, 'investigate');
  const changed = createTask({ ...report, runs: [{ ...report.runs[0], logSha256: 'b'.repeat(64) }] }, original.target, original.mode);
  assert.equal(restoreTask(changed, JSON.stringify(original)), null);
});

test('editing instructions invalidates earlier recorded checks while preserving their evidence', () => {
  const task = createTask(report, { kind: 'finding', id: 'P1' }, 'investigate');
  const recorded = { ...task, checks: task.checks.map(check => ({ ...check, status: 'passed' as const, evidence: 'Artifact for the original task.' })) };
  assert.equal(verificationStatus(recorded), 'Checks recorded (manual)');
  const revised = { ...recorded, instructions: 'Investigate a different boundary.' };
  assert.equal(verificationStatus(revised), 'Awaiting verification');
  assert.doesNotMatch(taskMarkdown(revised), /\[x\]/);
  assert.match(taskMarkdown(revised), /Artifact for the original task/);
});

test('architecture and harness tasks carry distinct proposals and checks', () => {
  const guidance = { rationale: 'The caller cannot distinguish partial results.', design: 'Propagate completeness to the caller.', preserve: 'Keep the complete-page path unchanged.', harness: 'Add boundary cases to the existing pagination suite.', baseline: 'The happy-path fixture fits on one page.', reject: 'Reject silent truncation at the page cap.', accept: 'Accept complete results ending at the cap.', evidence: concern.evidence };
  const reviewed = { ...report, review: { ...report.review!, patterns: [{ ...concern, guidance }] } };
  for (const mode of ['architecture','harness'] as const) {
    const task = createTask(reviewed, { kind:'finding', id:'P1' }, mode);
    assert.ok(task.instructions.includes(mode === 'architecture' ? guidance.design : guidance.harness));
    assert.ok(taskMarkdown(task).includes(guidance.accept));
  }
});
