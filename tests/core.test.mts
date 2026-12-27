import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLcov, parseSimplecov, parseIstanbul, sampleTests, sourcePath, embedJson } from '../scripts/core.mts';

test('LCOV counts executable lines and branches, preserving zero hits', () => {
  const [file] = parseLcov('SF:lib/a.ts\nDA:2,3\nDA:5,0\nBRDA:2,0,0,1\nBRDA:2,0,1,-\nFN:1,a\nFNDA:2,a\nend_of_record\n');
  assert.deepEqual(file.lines, { '2': 3, '5': 0 });
  assert.deepEqual(file.metrics.lines, { covered: 1, total: 2 });
  assert.deepEqual(file.metrics.branches, { covered: 1, total: 2 });
  assert.deepEqual(file.metrics.functions, { covered: 1, total: 1 });
});

test('LCOV merges repeated records without double counting denominators', () => {
  const [file] = parseLcov('SF:a.ts\nDA:1,0\nDA:2,1\nend_of_record\nSF:a.ts\nDA:1,1\nDA:2,0\nend_of_record\n');
  assert.deepEqual(file.metrics.lines, { covered: 2, total: 2 });
});

test('LCOV preserves separate same-named functions emitted by Node coverage', () => {
  const [file] = parseLcov('SF:a.ts\nDA:1,1\nFN:1,assert\nFN:9,assert\nFNDA:1,assert\nFNDA:0,assert\nFNF:2\nFNH:1\nend_of_record\n');
  assert.deepEqual(file.metrics.functions, { covered: 1, total: 2 });
});

test('SimpleCov unions suites and ignores non-executable null entries', () => {
  const [file] = parseSimplecov({ unit: { coverage: { 'a.rb': { lines: [null, 0, 1] } } }, integration: { coverage: { 'a.rb': { lines: [null, 1, 0] } } } });
  assert.deepEqual(file.metrics.lines, { covered: 2, total: 2 });
  assert.equal(file.metrics.branches, null);
});

test('Istanbul lines use statement start locations and any hit on a shared line', () => {
  const [file] = parseIstanbul({ 'a.ts': { path: 'a.ts', statementMap: { '0': { start: { line: 2 }, end: { line: 4 } }, '1': { start: { line: 2 }, end: { line: 2 } } }, s: { '0': 0, '1': 3 }, b: { '0': [1, 0] }, f: { '0': 1 } } });
  assert.deepEqual(file.lines, { '2': 3 });
  assert.deepEqual(file.metrics.lines, { covered: 1, total: 1 });
  assert.deepEqual(file.metrics.branches, { covered: 1, total: 2 });
});

test('sampling returns five distinct tests per type deterministically across files', () => {
  const inventory = ['unit', 'integration'].flatMap(type => Array.from({ length: 10 }, (_, n) => ({ id: `${type}-${n}`, type, path: `test/${n}.ts`, name: `case ${n}`, line: 1, endLine: 5, classification: 'fixture' })));
  const selected = sampleTests(inventory, 'stable-seed');
  assert.equal(selected.length, 10);
  assert.equal(new Set(selected.map(t => t.id)).size, 10);
  assert.deepEqual(selected, sampleTests([...inventory].reverse(), 'stable-seed'));
  assert.equal(selected.filter(t => t.type === 'unit').length, 5);
  assert.equal(sampleTests(inventory.slice(0, 2), 'stable-seed').length, 2);
});

test('paths stay within the source root and reject credential paths', () => {
  assert.equal(sourcePath('/repo/lib/a.ts', '/repo'), 'lib/a.ts');
  for (const bad of ['../other.ts', '/other/a.ts', '.env', 'keys/id_rsa', 'private.pem', 'secrets/a.ts']) assert.throws(() => sourcePath(bad, '/repo'));
});

test('embedded source cannot break out of a JSON script element', () => {
  const value = { code: '</script><script>alert(1)</script>\u2028' };
  const encoded = embedJson(value);
  assert.equal(encoded.includes('</script>'), false);
  assert.deepEqual(JSON.parse(encoded), value);
});
