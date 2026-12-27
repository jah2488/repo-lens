import test from 'node:test';
import assert from 'node:assert/strict';
import {measureDependencies} from '../scripts/deps-core.mts';
import {staticImports} from '../scripts/map-core.mts';
import {compareAudits} from '../scripts/delta-core.mts';
import {checkKinds} from '../scripts/check-kinds.mts';
import {storyReport} from './story-fixture.mts';
const source = (path:string,names:readonly string[],role:'source'|'test'='source') => ({...storyReport.files[0],path,role,source:names.map(s => 'import '+JSON.stringify(s)+';').join('\n')});
const files = [source('a.ts',['@scope/pkg/sub','@scope/pkg','node:fs','path','fs/promises','@/ui','~/utils','#app','unexpected/sub','alias/lib']),source('a.test.ts',['@scope/pkg','unexpected/sub'],'test')];
const pkg = JSON.stringify({dependencies:{'@scope/pkg':'^1',unused:'*'},devDependencies:{build:'1'},peerDependencies:{plugin:'^1'},optionalDependencies:{extra:'latest'},workspaces:['apps/*']});
const read = (texts:Readonly<Partial<Record<string,string>>>,nested=false) => measureDependencies(texts,{files,inventory:staticImports(files),nested});
for (const version of [2,3]) test('npm lock v'+version+' joins root declarations to versions and distinct importing files',() => {
  const lock = {lockfileVersion:version,packages:{'':{},'node_modules/@scope/pkg':{version:'1.2.0'},'node_modules/child':{version:'2.0.0'}}};
  const {data,limitations} = read({'package.json':pkg,'package-lock.json':JSON.stringify(lock),'tsconfig.json':'{ /* project aliases */ "compilerOptions":{"paths":{"alias/*":["src/*"],"@/*":["src/*"],"~/*":["*"],"#app":["app"]}},}'});
  assert.deepEqual(data?.direct.find(d => d.name === '@scope/pkg'),{name:'@scope/pkg',ecosystem:'npm',declared:'^1',group:'runtime',resolved:'1.2.0',imported:{source:1,test:1}});
  assert.deepEqual(data?.direct.map(d => d.group).sort(),['dev','optional','peer','runtime','runtime']);
  assert.equal(data?.transitive,1);
  assert.deepEqual(data?.undeclared,[{specifier:'unexpected/sub',example:{path:'a.ts',line:9},files:2}]);
  assert.deepEqual(data?.aliases,[]);
  assert.match(limitations.join(' '),/root only/i);
});
test('missing lock and alternative locks preserve declarations and qualify resolution',() => {
  for (const name of ['pnpm-lock.yaml','yarn.lock','']) {
    const result = read({'package.json':pkg,...(name ? {[name]:'ignored'} : {})});
    assert.equal(result.data?.direct[0].resolved,null);
    assert.equal(result.data?.transitive,null);
    if (name) assert.ok(result.limitations.join('').includes(name));
    assert.deepEqual(result.data?.aliases,['#app','@/ui','~/utils']);
  }
  assert.match(read({'package.json':'{}'},true).limitations.join(' '),/root only/i);
});
test('support imports cannot meet a source check and a test-only scan cannot cover unscanned source',() => {
  const support = {...files[0],role:'support' as const};
  const counts = (rows:typeof storyReport.files) => measureDependencies({'package.json':pkg},{files:rows,inventory:staticImports(rows),nested:false}).data?.direct.find(d => d.name === '@scope/pkg')?.imported;
  assert.deepEqual(counts([source('empty.ts',[]),files[1],support]),{source:0,test:1});
  assert.equal(counts([source('app.vue',[]),files[1]]),null);
});
test('npm lock supplies versions when an alternate lockfile also exists',() => {
  const result = read({'package.json':pkg,'yarn.lock':'','package-lock.json':JSON.stringify({lockfileVersion:3,packages:{'node_modules/@scope/pkg':{version:'2'}}})});
  assert.equal(result.data?.direct.find(d => d.name === '@scope/pkg')?.resolved,'2');
});
const gems = 'GEM\n  remote: https://example.invalid/\n  specs:\n    rack (3.1.0)\n      base (~> 1)\n    base (1.0.0)\n\nPLATFORMS\n  ruby\n\nDEPENDENCIES\n  rack (~> 3)\n';
test('Bundler records direct constraints and versions and leaves import use unmeasured',() => {
  const result = read({'Gemfile.lock':gems});
  assert.deepEqual(result.data?.direct[0],{name:'rack',ecosystem:'bundler',declared:'~> 3',resolved:'3.1.0',group:'runtime',imported:null});
  assert.equal(result.data?.transitive,1);
  assert.match(result.limitations.join(' '),/Bundler.*import/i);
});
test('absent and malformed manifests never imply zero dependencies',() => {
  assert.deepEqual(read({}).data,null);
  assert.ok(read({}).limitations.includes('No supported dependency manifest was found.'));
  for (const texts of [{'package.json':'{'},{'package.json':'{"dependencies":[]}'},{'Gemfile.lock':'oops'},{'Gemfile.lock':'DEPENDENCIES\nRACK 2.0'}]) {
    const result = read(texts);
    assert.equal(result.data,null);
    assert.match(result.limitations.join(' '),/unmeasured/i);
  }
});
test('dependency checks distinguish source use, absence, unknown and missing declarations',() => {
  const report = {...storyReport,dependencies:read({'package.json':pkg,'Gemfile.lock':gems}).data};
  for (const [name,state] of [['@scope/pkg','met'],['unused','open'],['rack','unmeasured'],['missing','unmeasured']]) assert.equal(checkKinds['dependency-imported'].read({kind:'dependency-imported',name},report).state,state);
});
test('Changes compares dependency identity and known resolutions',() => {
  const dep = (name:string,version:string|null) => ({ecosystem:'npm',name,version});
  const record = {sourceDigest:'d',commit:'c',generatedAt:'today',findings:null};
  const a = dep('a','1'),b = dep('b',null),c = dep('c','1');
  const then = {...record,dependencies:[a,b]},now = {...record,dependencies:[{...a,version:'2'},c]};
  assert.deepEqual(compareAudits(then,now,[]).dependencies,{added:[c],removed:[b],changed:[{ecosystem:'npm',name:'a',then:'1',now:'2'}]});
  assert.equal(compareAudits(record,now,[]).dependencies,null);
  assert.deepEqual(compareAudits(then,{...then,dependencies:[{...a,version:null},b]},[]).dependencies?.changed,[]);
});

test('declaration files cannot establish runtime use of a dependency',() => {
  const scope = [source('a.ts',[]),...['ts','mts','cts'].map(ext => source('globals.d.'+ext,['unused']))];
  const result = measureDependencies({'package.json':pkg},{files:scope,inventory:staticImports(scope),nested:false});
  assert.equal(result.data?.direct.find(d => d.name === 'unused')?.imported?.source,0);
});
