import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { collect, inventory, snapshot, verifyEvidence, writeJson } from '../scripts/collect.mts';
import { render, runAudit } from '../scripts/audit.mts';
import { captureCommand } from '../scripts/run.mts';
import { buildFileIndex } from '../scripts/insights.mts';
import type { AuditConfig, CommandSpec } from '../scripts/model.mts';

function fixture(commands: readonly CommandSpec[]): AuditConfig {
  mkdirSync('.agents/screenshots/fixtures', { recursive: true });
  const directory = mkdtempSync(resolve('.agents/screenshots/fixtures/evidence-'));
  const root = resolve(directory, 'repo'), output = resolve(directory, 'report');
  mkdirSync(root); mkdirSync(output);
  execFileSync('git', ['init', '-q', root]);
  writeFileSync(resolve(root, 'a.ts'), 'export const a = 1;\n');
  return { name: 'Evidence fixture', root, output, source: ['*.ts'], tests: [], commands, sampleSeed: 'fixture', churnDays: 7, scope: 'one line', limitations: [] };
}

async function measure(config: AuditConfig) {
  writeJson(resolve(config.output, 'snapshot.json'), snapshot(config, inventory(config)));
  const runs = [];
  for (const command of config.commands) runs.push(await captureCommand(command, config.root, config.output));
  writeJson(resolve(config.output, 'runs.json'), runs);
  return collect(config);
}

test('a failed report render leaves the fix ledger byte-identical', async () => {
  const config = fixture([]), dir = resolve(config.root, '.repo-lens');
  mkdirSync(dir);
  const path = resolve(dir, 'fixes.json'), raw = '{"version":1,"fixes":[]}';
  writeFileSync(path, raw);
  mkdirSync(resolve(config.output, 'index.html'));
  await assert.rejects(runAudit(config), /EISDIR/);
  assert.equal(readFileSync(path, 'utf8'), raw);
  assert.equal(existsSync(resolve(dir, 'audits.json')), false);
});

test('coverage selects the exact configured artifact independently of order and basename collisions', async () => {
  const uncovered = 'SF:a.ts\nDA:1,0\nLF:1\nLH:0\nend_of_record\n';
  const covered = uncovered.replace('DA:1,0', 'DA:1,1').replace('LH:0', 'LH:1');
  const command = { id: 'coverage', argv: [process.execPath, '-e', `const fs=require('node:fs');fs.writeFileSync('othercoverage.lcov',${JSON.stringify(covered)});fs.writeFileSync('nested/coverage.lcov',${JSON.stringify(covered)});fs.writeFileSync('coverage.lcov',${JSON.stringify(uncovered)});`], artifacts: ['othercoverage.lcov', 'nested/coverage.lcov', 'coverage.lcov'], note: 'Distinct coverage artifacts' };
  const config: AuditConfig = { ...fixture([command]), coverage: { run: 'coverage', path: 'coverage.lcov', format: 'lcov' } };
  const report = await measure(config);
  assert.deepEqual(report.files[0].coverage?.metrics.lines, { covered: 0, total: 1 });
  writeJson(resolve(config.output, 'runs.json'), report.runs.map(run => ({ ...run, artifacts: [...run.artifacts].reverse() })));
  assert.deepEqual(collect(config).files[0].coverage?.metrics.lines, { covered: 0, total: 1 });
});

test('nested configured static artifact retains its identity after capture', async () => {
  const sarif = { runs: [{ tool: { driver: { name: 'fixture' } }, results: [{ ruleId: 'danger', message: { text: 'Diagnostic' }, locations: [{ physicalLocation: { artifactLocation: { uri: 'a.ts' }, region: { startLine: 1 } } }] }] }] };
  const command = { id: 'lint', argv: [process.execPath, '-e', `require('node:fs').writeFileSync('nested/lint.sarif',${JSON.stringify(JSON.stringify(sarif))})`], artifacts: ['nested/lint.sarif'], note: 'Nested SARIF' };
  const report = await measure({ ...fixture([command]), staticAnalysis: [{ run: 'lint', format: 'sarif', artifact: 'nested/lint.sarif' }] });
  assert.equal(report.staticFindings?.length, 1);
  assert.equal(report.staticFindings?.[0].rule, 'danger');
});

test('re-render rejects altered or missing evidence and accepts intact evidence in its original directory', async () => {
  const config = fixture([{ id: 'repro', argv: [process.execPath, '-e', 'console.log("expected 2, actual 1");process.exit(1)'], note: 'Fixture reproduction' }]);
  const report = await measure(config);
  const withReview = { ...report, review: { sourceDigest: report.sourceDigest, reviewedAt: '2026-11-11', scope: 'Fixture', limitations: [], tests: [], checklist: [], patterns: [], principles: [{ id: 'R1', computed: 'fp_000000000001', fingerprint: 'fp_000000000001', title: 'Fixture', severity: 'medium' as const, principle: 'Correctness', observation: 'Expected 2, got 1', consequence: 'Fixture only', recommendation: 'Investigate', counterevidence: 'Fixture only', verification: 'Captured log', evidence: [{ path: 'a.ts', line: 1 }], assessment: { state: 'reproduced-defect' as const, note: 'Fixture', reproduction: { runId: 'repro', artifact: report.runs[0].log, expected: '2', actual: '1' } } }] } };
  const presentation = resolve(config.output, 'presentation'); mkdirSync(presentation);
  render(withReview, presentation, { reportDirectory: config.output });
  assert.throws(() => render(withReview, presentation), /ENOENT/);
  writeFileSync(resolve(config.output, report.runs[0].log), 'replaced evidence');
  assert.throws(() => render(withReview, presentation, { reportDirectory: config.output }), /hash mismatch/);
});

test('artifact and log receipts hash opaque bytes and reject a byte mutation', async () => {
  const config = fixture([]);
  const run = await captureCommand({ id: 'binary', argv: [process.execPath, '-e', 'const b=Buffer.from([0,128,255,254,1]);require("node:fs").writeFileSync("result.bin",b);process.stdout.write(b)'], artifacts: ['result.bin'], note: 'Binary bytes' }, config.root, config.output);
  for (const artifact of [{ path: run.log, sha256: run.logSha256 }, ...run.artifacts]) assert.equal(artifact.sha256, createHash('sha256').update(readFileSync(resolve(config.output, artifact.path))).digest('hex'));
  verifyEvidence([run], config.output);
  writeFileSync(resolve(config.output, run.artifacts[0].path), Buffer.from([0,129,255,254,1]));
  assert.throws(() => verifyEvidence([run], config.output), /hash mismatch/);
});

test('descendant output is bounded by the timeout and cannot mutate a returned log receipt', async () => {
  const config = fixture([]);
  const child = 'setTimeout(()=>console.log("late descendant"),600)';
  const run = await captureCommand({ id: 'background', argv: [process.execPath, '-e', `require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(child)}],{stdio:'inherit'}).unref();console.log('parent done')`], timeoutSeconds: .2, note: 'Bounded descendant' }, config.root, config.output);
  const captured = readFileSync(resolve(config.output, run.log));
  await new Promise(done => setTimeout(done, 800));
  assert.deepEqual(readFileSync(resolve(config.output, run.log)), captured, 'returned receipt must be immutable');
  assert.equal(run.exitCode, 0, 'parent exited successfully before the inherited output timeout');
  assert.match(captured.toString(), /parent done/);
  assert.equal(run.status, 'blocked');
  assert.match(run.note, /timed out/);
  verifyEvidence([run], config.output);
});

test('explicit inventories reject fractional, coerced and missing fields at the JSON boundary', async () => {
  const config = { ...fixture([]), testInventory: 'inventory.json' };
  const valid = { id: 'one', name: 'one', path: 'a.ts', line: 1, endLine: 1, type: 'unit', classification: 'Fixture' };
  writeFileSync(resolve(config.root, 'inventory.json'), JSON.stringify([valid]));
  const measured = await measure(config);
  assert.equal(measured.samples[0].line, 1);
  for (const change of [{ line: 1.5, endLine: 2 }, { endLine: 1.5 }, { line: '1' }, { endLine: '1' }, { id: '' }, { classification: null }]) {
    writeFileSync(resolve(config.root, 'inventory.json'), JSON.stringify([{ ...valid, ...change }]));
    assert.throws(() => collect(config), /Invalid test inventory/, JSON.stringify(change));
  }
});

test('static scans establish file-level zeros only for declared scope', async () => {
  for (const scope of [undefined, ['a.ts']]) {
    const command = { id: 'lint', argv: [process.execPath, '-e', 'console.log(JSON.stringify({runs:[{tool:{driver:{name:"lint"}},results:[]}]}))'], note: 'Empty static scan' };
    const rows = buildFileIndex(await measure({ ...fixture([command]), staticAnalysis: [{ run: 'lint', format: 'sarif', scope }] }));
    assert.equal(rows[0].diagnostics, scope ? 0 : null);
  }
});

test('one successful scan cannot promote another producer\'s partial out-of-scope diagnostic', async () => {
  const diagnostic = { ruleId: 'danger', message: { text: 'Partial observation' }, locations: [{ physicalLocation: { artifactLocation: { uri: 'a.ts' }, region: { startLine: 1 } } }] };
  const commands = [false, true].map(failed => ({ id: failed ? 'partial' : 'complete', argv: [process.execPath, '-e', `console.log(${JSON.stringify(JSON.stringify({ runs: [{ tool: { driver: { name: 'lint' } }, results: failed ? [diagnostic] : [] }] }))});process.exit(${failed ? 1 : 0})`], note: 'Mixed scans' }));
  const report = await measure({ ...fixture(commands), staticAnalysis: [{ run: 'complete', format: 'sarif', scope: ['a.ts'] }, { run: 'partial', format: 'sarif', scope: ['b.ts'] }] });
  const [row] = buildFileIndex(report);
  assert.equal(row.diagnostics, 1);
  assert.equal(row.diagnosticsState, 'partial');
  assert.equal(row.signals.some(signal => signal.key === 'diagnostics'), false);
});

test('unsupported files stay unmeasured', async () => {
  const config = { ...fixture([]), source: ['*.vue', '*.unknown'] };
  writeFileSync(resolve(config.root, 'a.vue'), '<template><h1>Hello</h1></template>\n<script>\nfunction sample(a){\nlet result=0;\nfor(const b of a){\nif(b>1)result+=b*2;\nelse result-=b;\n}\nreturn result;\n}\n</script>\n');
  writeFileSync(resolve(config.root, 'ignored.unknown'), 'UNSUPPORTED SOURCE\n');
  const rows = buildFileIndex(await runAudit(config));
  const ignored = rows.find(row => row.path === 'ignored.unknown')!;
  assert.equal(ignored.clones, null, 'ignored file has no per-file scan evidence');
  assert.equal(ignored.signals.some(signal => signal.key === 'clones'), false);
});
