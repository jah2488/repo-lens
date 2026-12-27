import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderHistory, runHistory, planHistory } from '../scripts/history.mts';

import { historyFixture as fixture } from './history-fixture.mts';

test('history help explains planning, pilot execution and cache refresh', () => {
  const text = execFileSync(process.execPath, ['scripts/history.mts', '--help'], { encoding: 'utf8' });
  for (const option of ['plan', '--pilot', '--refresh']) assert.ok(text.includes(option), option);
});

test('history executes the old tests, anchors churn historically and reuses verified evidence without changing the source checkout', async () => {
  const config = fixture();
  const before = execFileSync('git', ['-C', config.root, 'show-ref'], { encoding: 'utf8' });
  const plan = planHistory(config);
  assert.equal(plan.samples.length, 2);
  const first = await runHistory(config);
  const snapshots = first.points.flatMap(point => point.snapshot ? [point.snapshot] : []);
  assert.equal(snapshots.length, 2);
  const invalid = {...snapshots[0].runs[0],id:'invalid-history',status:'passed' as const,exitCode:7};
  const points = first.points.map((p,i) => i ? p : {...p,snapshot:{...snapshots[0],runs:[invalid]}});
  assert.throws(() => renderHistory({...first,points},config.output),/invalid-history/);
  assert.equal(snapshots[0].metrics.coverage.state, 'measured');
  assert.equal(snapshots[1].metrics.coverage.state, 'partial');
  assert.ok(snapshots.every(snapshot => snapshot.metrics.churn.value! > 0), 'Old churn must not use today as its window');
  assert.equal(execFileSync('git', ['-C', config.root, 'show-ref'], { encoding: 'utf8' }), before);
  assert.equal(execFileSync('git', ['-C', config.root, 'status', '--porcelain'], { encoding: 'utf8' }), '');
  const second = await runHistory(config);
  assert.deepEqual(second.points.map(point => point.snapshot?.id), first.points.map(point => point.snapshot?.id), 'Cache preserves execution identity');
  const configPath = resolve(snapshots[0].reportDirectory, 'config.json');
  const capturedConfig = readFileSync(configPath, 'utf8');
  writeFileSync(configPath, capturedConfig.replace('"churnDays": 7', '"churnDays": 90'));
  await assert.rejects(runHistory(config), /hash mismatch/i, 'Changed measurement config must invalidate cache evidence');
  writeFileSync(configPath, capturedConfig);
  const log = resolve(snapshots[0].reportDirectory, snapshots[0].runs[0].log);
  writeFileSync(log, 'tampered');
  await assert.rejects(runHistory(config), /hash mismatch/i);
  assert.ok(readFileSync(resolve(config.output, 'index.html'), 'utf8').includes('Historical fixture'));
});

test('changed recipe uses new evidence and an active lock prevents concurrent mutation', async () => {
  const config = fixture();
  const first = await runHistory(config);
  const second = await runHistory({ ...config, audit: { ...config.audit, churnDays: 14 } });
  assert.notEqual(second.points[0].snapshot?.id, first.points[0].snapshot?.id);
  const manifest = readFileSync(resolve(config.output, 'history.json'), 'utf8');
  writeFileSync(resolve(config.output, '.history.lock'), 'active fixture lock');
  await assert.rejects(runHistory(config), /EEXIST/);
  assert.equal(readFileSync(resolve(config.output, 'history.json'), 'utf8'), manifest);
});

test('failed setup blocks project commands but preserves independent static measurements', async () => {
  const config = fixture();
  const result = await runHistory({ ...config, setup: [{ id: 'install', argv: [process.execPath, '-e', 'process.exit(1)'], note: 'Deliberate fixture failure' }] });
  const snapshots = result.points.flatMap(point => point.snapshot ? [point.snapshot] : []);
  assert.equal(snapshots.length, 2);
  assert.ok(snapshots.every(snapshot => snapshot.runs.find(run => run.id === 'coverage')?.status === 'blocked'));
  assert.ok(snapshots.every(snapshot => snapshot.metrics.coverage.value === null));
  assert.ok(snapshots.every(snapshot => snapshot.metrics.cyclomatic.value === 1));
});

test('setup cannot switch a historical sample to another clean revision', async () => {
  const config = fixture();
  const result = await runHistory({ ...config, setup: [{ id: 'switch', argv: ['git', 'checkout', 'main'], note: 'Deliberate wrong-revision fixture' }] });
  assert.equal(result.points[0].snapshot, null);
  assert.match(result.points[0].reason, /revision/i);
});

for (const hidden of [false, true]) test(`historical source rejects ${hidden ? 'hidden tracked edits' : 'untracked generated source'}`, async () => {
    const config = fixture();
    const setup = hidden ? [
      { id: 'hide', argv: ['git', 'update-index', '--assume-unchanged', 'src/a.mjs'], note: 'Hide index change' },
      { id: 'change', argv: [process.execPath, '-e', 'require("node:fs").writeFileSync("src/a.mjs","export const changed=1;\\n")'], note: 'Alter selected source' },
    ] : [{ id: 'generate', argv: [process.execPath, '-e', 'require("node:fs").writeFileSync("src/generated.mjs","export const generated=1;\\n")'], note: 'Add uncommitted source' }];
    const result = await runHistory({ ...config, to: config.from, setup });
    assert.equal(result.points[0].snapshot === null, true, hidden ? 'hidden bytes must be rejected' : 'generated source must be rejected');
    assert.match(result.points[0].reason, /historical source/i);
});

test('replacement refs cannot redefine the selected historical commit', async () => {
  const config = fixture();
  const script = `const {execFileSync}=require('node:child_process');const fs=require('node:fs');const git=(...args)=>execFileSync('git',['-c','user.name=Fixture','-c','user.email=fixture@example.invalid',...args],{encoding:'utf8'}).trim();const original=git('rev-parse','HEAD');fs.writeFileSync('src/a.mjs','export function replacement() { return 999; }\\n');git('add','src/a.mjs');const tree=git('write-tree');const replacement=git('commit-tree',tree,'-m','replacement');git('replace',original,replacement);`;
  const result = await runHistory({ ...config, to: config.from, setup: [{ id: 'replace', argv: [process.execPath, '-e', script], note: 'Substitute commit tree' }] });
  assert.equal(result.points[0].snapshot === null, true, 'replacement refs must not substitute committed source');
});

test('replacing a configured executable invalidates cached execution', async () => {
  const config = fixture();
  const setup = resolve(config.root, '..', 'setup.sh');
  writeFileSync(setup, '#!/bin/sh\nexit 0\n'); chmodSync(setup, 0o755);
  const withSetup = { ...config, setup: [{ id: 'fixture', argv: [setup], note: 'Mutable toolchain fixture' }] };
  const first = await runHistory(withSetup);
  writeFileSync(setup, '#!/bin/sh\nexit 1\n');
  const second = await runHistory(withSetup);
  assert.notEqual(first.points[0].snapshot?.id, second.points[0].snapshot?.id);
  assert.equal(second.points[0].snapshot?.runs[0].status, 'failed');
});

test('history samples ignore review and test inventory from a JSON recipe', async () => {
  const config = fixture();
  const audit = { ...config.audit, review: 'src/a.mjs', testInventory: 'src/a.mjs' };
  const { points } = await runHistory({ ...config, to: config.from, audit });
  assert.ok(points[0].snapshot, points[0].reason);
  const sample = JSON.parse(readFileSync(resolve(points[0].snapshot.reportDirectory, 'config.json'), 'utf8'));
  assert.equal(sample.review, undefined);
  assert.equal(sample.testInventory, undefined);
});

test('changing an absolute interpreter script invalidates cached execution', async () => {
  const config = fixture();
  const script = resolve(config.root, '..', 'setup.mjs');
  writeFileSync(script, 'process.exit(0);\n');
  const withSetup = { ...config, setup: [{ id: 'fixture', argv: [process.execPath, script], note: 'External script fixture' }] };
  const first = await runHistory(withSetup);
  writeFileSync(script, 'process.exit(1);\n');
  const second = await runHistory(withSetup);
  assert.notEqual(first.points[0].snapshot?.id, second.points[0].snapshot?.id);
  assert.equal(second.points[0].snapshot?.runs[0].status, 'failed');
});
