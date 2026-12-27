import test from 'node:test';
import assert from 'node:assert/strict';
import { documentationClaims } from '../scripts/docs-core.mts';

const measure = (lines: readonly string[], scripts: readonly string[] | null = ['build','test'], targets: readonly string[] | null = ['deploy']) =>
  documentationClaims([{path:'guide.md',source:lines.join('\n')}], {tracked:['lib/file.ts','Makefile'],scripts,targets})!;
test('inline paths compare exact tracked names and directory prefixes after trimming annotations', () => {
  const result = measure(['Read `./lib/file.ts:17`, `lib/gone.ts:2` or `file.ts:7`.','Try `lib/`, `libs/`, `./Makefile`.']);
  assert.deepEqual(result.files,['guide.md']);
  assert.deepEqual(result.claims.map(c => [c.doc,c.line,c.kind,c.text,c.resolves]), [
    ['guide.md',1,'path','./lib/file.ts:17',true],['guide.md',1,'path','lib/gone.ts:2',false],['guide.md',1,'path','file.ts:7',false],
    ['guide.md',2,'path','lib/',true],['guide.md',2,'path','libs/',false],['guide.md',2,'path','./Makefile',true]]);
});
test('prose, fenced paths, nonliteral tokens and module specifiers produce no path claims', () => {
  const tokens = ['https://example.com/a','@scope/pkg','node:fs','node:fs/promises','src/*.ts','a/{b}','q?.ts','a/<b>','a/$VAR','/abs/file.ts','C:\\work/file.ts','two words.ts','word'];
  assert.deepEqual(measure([tokens.map(t => '`'+t+'`').join(' '),'lib/file.ts and npm run missing','``many.ts``','```md','`lib/missing.ts`','```']).claims,[]);
});
test('each command form resolves by its manifest and keeps the physical line', () => {
  for (const cmd of ['npm run','pnpm','pnpm run','yarn','yarn run','make']) {
    const good = cmd === 'make' ? 'deploy' : 'build', kind = cmd === 'make' ? 'make-target' : 'npm-script';
    assert.deepEqual(measure(['Run `'+cmd+' '+good+'`.','~~~sh',cmd+' missing','~~~']).claims.map(c => [c.line,c.kind,c.text,c.resolves]),
      [[1,kind,cmd+' '+good,true],[3,kind,cmd+' missing',false]]);
  }
});
test('absolute Windows paths and extension-only tokens are outside the path grammar', () => {
  assert.deepEqual(measure(['`\\\\host\\share\\file.ts` `\\root\\file.ts` `.mts` `.env.local`']).claims.map(c => c.text),['.env.local']);
});

test('incomplete invocations and quoted fenced paths stay unclassified', () => {
  assert.deepEqual(measure(['`pnpm run`','`yarn run --help`','> ```sh','> npm run build','> echo `fenced.ts`','> ```']).claims.map(c => c.text),['npm run build']);
});

test('command arguments with separators inside quotes do not introduce a script claim', () => {
  assert.deepEqual(measure(['```sh','echo "a; npm run absent now"','npm run build && yarn run absent','```']).claims.map(c => c.text),['npm run build','yarn run absent']);
});
test('commands skip bare builtins and unavailable manifests', () => {
  for (const manager of ['pnpm','yarn']) {
    const builtins = ['install','add','ci','init','exec','dlx','publish','link','why'];
    assert.deepEqual(measure(builtins.map(b => '`'+manager+' '+b+'`')).claims,[]);
    assert.deepEqual(measure(['`'+manager+' run install`']).claims.map(c => c.resolves),[false]);
  }
  assert.deepEqual(measure(['`npm test` `npm install`','`npm run test`'],[]).claims,[]);
  assert.equal(measure(['`npm run test`']).claims[0].resolves,true);
  assert.deepEqual(measure(['`npm run build` `pnpm start` `yarn run build` `make deploy`'],null,null).claims,[]);
  assert.equal(documentationClaims([],{tracked:[],scripts:[],targets:[]}),null);
});

for (const [ignored,good,bad] of [
  ['report.json index.html theme.css bundle.js error.log package.lock','tracked.json','out/missing.json'],
  ['127.0.0.1 localhost localhost:8080','lib/hosts.ts','127.0.0.1.ts'],
  ['rows[0] src/"key"','lib/row.ts','lib/key.ts'],
  ['origin/main flog-ts/1','src/lib','src/lib/missing'],
]) test('path exclusions preserve neighbouring claims: '+ignored, () => {
  const source = [...ignored.split(' '),good,bad].map(token => '`'+token+'`').join(' ');
  const tracked = [good === 'src/lib' ? good+'/file' : good];
  assert.deepEqual(documentationClaims([{path:'README.md',source}],{tracked,scripts:[],targets:[]})!.claims.map(c => [c.text,c.resolves]),[[good,true],[bad,false]]);
});
test('docsIgnore matches claim text including command claims', () => {
  const source = '`out/generated.ts` `src/ok.ts` `src/missing.ts` `npm run ignored`';
  assert.deepEqual(documentationClaims([{path:'README.md',source}],{tracked:['src/ok.ts'],scripts:[],targets:[],ignore:['out/**','npm run ignored']})!.claims.map(c => [c.text,c.resolves]),
    [['src/ok.ts',true],['src/missing.ts',false]]);
});

test('leaving a quoted fence restores prose and counts excluded path tokens',() => {
  const result = measure(['> ~~~sh','> echo `hidden.ts`','Read `src/[slug].ts` and `src/"key".ts`.','Skip `branch/main`, `schema.json`, and `ordinary`.']);
  assert.deepEqual(result.claims.map(c => [c.text,c.line]),[['src/[slug].ts',3],['src/"key".ts',3]]);
  assert.equal(result.excluded,2);
});
