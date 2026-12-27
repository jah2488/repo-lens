import test from 'node:test';
import assert from 'node:assert/strict';
import { staticImports } from '../scripts/map-core.mts';
import { orphanCandidates } from '../scripts/orphans-core.mts';
import type { SourceFile } from '../scripts/model.mts';

const file = (path: string, source = '', role: SourceFile['role'] = 'source'): SourceFile =>
  ({ path, source, role, sha256: path, mutation: null, coverage: null, churn: null, functions: [] });
test('only scanned source without another runtime importer or entry is a candidate', () => {
  const files = [file('use.test.ts', "import './used'; import type { T } from './types';", 'test'),
    file('used.ts'), file('types.ts'), file('self.ts', "import './self'"), file('broken.ts', 'const ='), file('data.py'),
    file('load.js', "import './from-support'", 'support'), file('from-support.ts')];
  const result = orphanCandidates(files,staticImports(files),{pkg:{},globs:[]})!;
  assert.deepEqual(result.candidates.map(c => c.path), ['self.ts','types.ts']);
  assert.ok(result.candidates.every(c => c.reason.length > 0));
  assert.deepEqual(result.unscanned,['broken.ts','data.py']);
  assert.equal(result.entries,0);
});
test('entry points include manifest leaves, exact script tokens and configured globs', () => {
  const files = ['main.js','module.js','bin.js','export.js','nested.js','script.js','route/page.js','cript.js'].map(p => file(p));
  for (const bin of ['./bin.js',{ cli:'./bin.js' }]) {
    const manifest = { main:'./main.js', module:'module.js', bin, exports:{'.':{ import:'./export.js',default:[null,'./nested.js'] }}, scripts:{go:'node  ./script.js\t&& echo foo'} };
    const result = orphanCandidates(files,staticImports(files),{pkg:manifest,globs:['route/**']})!;
    assert.deepEqual(result.candidates.map(c => c.path),['cript.js']);
    assert.equal(result.entries,7);
  }
});
test('an entirely unscanned or empty source scope has no orphan count', () => {
  for (const files of [[],[file('a.py'),file('b.js','let =')]]) assert.equal(orphanCandidates(files,staticImports(files),{pkg:{},globs:[]}),null);
});

test('whole inventory path literals in another file identify distinct entry points', () => {
  const files = [file('assets/a.ts'), file('assets/b.ts'), file('assets/self.ts', "'assets/self.ts'"),
    file('build.ts', "read('assets/a.ts'); read(`assets/a.ts`); read('b.ts'); read('prefix/assets/b.ts'); // 'assets/b.ts'",'support')];
  const reading = orphanCandidates(files,staticImports(files),{pkg:{},globs:[]})!;
  assert.deepEqual(reading.candidates.map(c => c.path),['assets/b.ts','assets/self.ts']);
  assert.equal(reading.entries,1);
  assert.deepEqual(reading.literalEntries,['assets/a.ts']);
});

test('a quoted path inside a Ruby string only counts when it is the whole value', () => {
  const files = [file('a.ts'),file('b.ts'),file('build.rb', `puts "'a.ts'"; read('b.ts')`,'support')];
  assert.deepEqual(orphanCandidates(files,staticImports(files),{pkg:{},globs:[]})!.candidates.map(c => c.path),['a.ts']);
});

test('declarations and type-only specifiers cannot establish orphan entry points',() => {
  const files = [file('src/a.ts'),file('src/b.ts'),file('src/c.ts'),file('src/use.ts',"import type {T} from 'src/a.ts'; export type {U} from 'src/b.ts'; import type C = require('src/c.ts')"),
    ...['ts','mts','cts'].map(ext => file('globals.d.'+ext,"import './src/c'; declare const path: 'src/a.ts'"))];
  const result = orphanCandidates(files,staticImports(files),{pkg:{},globs:[]})!;
  assert.deepEqual(result.candidates.map(c => c.path),['src/a.ts','src/b.ts','src/c.ts','src/use.ts']);
  assert.deepEqual(result.literalEntries,[]);
});
