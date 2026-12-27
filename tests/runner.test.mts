import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, symlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { captureCommand, readSource } from '../scripts/run.mts';
import { extractTests } from '../scripts/inventory.mts';

mkdirSync('.agents/screenshots/fixtures', { recursive: true });
const fixture = () => mkdtempSync(resolve('.agents/screenshots/fixtures/run-'));

test('a failing command stays failed and captures both output streams', async () => {
  const root = fixture();
  const result = await captureCommand({ id: 'fail', argv: [process.execPath, '-e', 'console.log("ran");console.error("failure");process.exit(7)'], note: 'fixture' }, root, root);
  assert.equal(result.status, 'failed');
  assert.equal(result.exitCode, 7);
  assert.match(readFileSync(resolve(root, result.log), 'utf8'), /failure/);
});

test('pre-existing artifacts are rejected before a command can reuse them', async () => {
  const root = fixture();
  writeFileSync(resolve(root, 'old.lcov'), 'stale');
  await assert.rejects(captureCommand({ id: 'stale', argv: [process.execPath, '-e', ''], note: 'fixture', artifacts: ['old.lcov'] }, root, root), /already exists/);
});

test('source reading rejects symlink escape', () => {
  const root = fixture();
  symlinkSync('/etc/hosts', resolve(root, 'escape.ts'));
  assert.throws(() => readSource(root, 'escape.ts'), /symlink/);
});

test('test inventory extracts real test bodies and excludes comments and suites', () => {
  const source = '// test("fake", () => {});\nimport {test} from "node:test";\ndescribe("suite",()=>{test("adds",()=>{assert.equal(add(1,2),3)});});\ntest.skip("skipped",()=>{});';
  const tests = extractTests('test/a.test.ts', source, { classification: { type: 'unit', reason: 'pure function' } });
  assert.equal(tests.length, 1);
  assert.equal(tests[0].name, 'adds');
  assert.equal(tests[0].type, 'unit');
  assert.equal(tests[0].line, 3);
});

test('source anchors use physical file lines when strings contain Unicode separators', () => {
  const result = extractTests('test/a.ts', 'const text="a\u2028b\u2029c";\ntest("actual",()=>{});');
  assert.equal(result[0].line, 2);
});

test('explicit fixture aliases include browser tests without guessing from names', () => {
  assert.equal(extractTests('a.mts', 'adminTest("journey",async ({page})=>{await page.goto("/")});', { testNames: ['adminTest'] }).length, 1);
});

test('skipped parents prune their descendants while active nested subtests are inventoried', () => {
  const source = 'test.skip("skip",()=>{test("hidden",()=>{});}); describe.skip("suite",()=>{test("hidden too",()=>{});}); test("outer",async t=>{await t.test("inner",()=>{});});';
  assert.deepEqual(extractTests('a.mts', source).map(test => test.name), ['outer', 'inner']);
});

test('literal skip and todo reasons exclude tests and descendants while dynamic options remain uncertain', () => {
  const source = `test('disabled', {skip: 'database unavailable'}, () => {});
    test('later', {'todo': 'pending work'}, () => {});
    describe('disabled suite', {skip: 'reason'}, () => {test('hidden', () => {})});
    test('active', {skip: false}, () => {});
    test('empty reason', {skip: ''}, () => {});
    test('dynamic', {skip: shouldSkip}, () => {});`;
  assert.deepEqual(extractTests('a.mts', source).map(item => item.name), ['active', 'empty reason', 'dynamic']);
});

test('artifact destination directories exist before the test process runs', async () => {
  const root = fixture();
  const result = await captureCommand({ id: 'artifact', argv: [process.execPath, '-e', 'require("node:fs").writeFileSync("nested/coverage.lcov","fresh")'], artifacts: ['nested/coverage.lcov'], note: 'fixture' }, root, root);
  assert.equal(result.status, 'passed');
  assert.equal(result.artifacts.length, 1);
});
