import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { rmSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

test('Flog CLI explains source files and returns nonzero for malformed source', t => {
  const root = mkdtempSync(resolve(tmpdir(),'repo-lens-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const valid = resolve(root, 'good.ts'), invalid = resolve(root, 'bad.ts');
  writeFileSync(valid, 'function f() { return work(); }');
  writeFileSync(invalid, 'function broken( {');
  const run = spawnSync(process.execPath, ['scripts/flog-ts.mts', '--json', valid, invalid], { encoding: 'utf8' });
  assert.equal(run.status, 1);
  const result = JSON.parse(run.stdout);
  assert.equal(result.version, 'flog-ts/1');
  assert.equal(result.files[0].functions[0].score, 1);
  assert.equal(result.files[0].functions[0].contributions[0].line, 1);
  assert.match(result.files[1].error, /Parsing error/);
  assert.deepEqual(result.files[1].functions, []);
  const help = spawnSync(process.execPath, ['scripts/flog-ts.mts', '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--json/);
});
