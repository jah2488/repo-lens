import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {parseStryker} from '../scripts/mutation-core.mts';
import {runAudit} from '../scripts/audit.mts';
import {collect, inventory, snapshot, writeJson} from '../scripts/collect.mts';
import {captureCommand} from '../scripts/run.mts';
import {checkKinds} from '../scripts/check-kinds.mts';
import {compareAudits} from '../scripts/delta-core.mts';
import {storyReport} from './story-fixture.mts';
import type {AuditConfig,AuditLog} from '../scripts/model.mts';

const mutant = (status:string) => ({status,mutatorName:'BooleanLiteral',replacement:'false',location:{start:{line:2,column:0},end:{line:2,column:4}}});
const statuses = ['Killed','Survived','Timeout','NoCoverage','CompileError','RuntimeError','Ignored','Pending'];
const mutations = {files:{'./a.ts':{mutants:statuses.map(mutant)},'b.ts':{mutants:[]},'vendor.ts':{mutants:[mutant('Killed')]}}};
const measured = {killed:1,survived:1,timeout:1,noCoverage:1,survivors:[{line:2,endLine:2,mutator:'BooleanLiteral',replacement:'false'}]};
function fixture(t:TestContext, raw:string | null, exit=0):AuditConfig {
  const root = mkdtempSync(resolve(tmpdir(),'lens-mutants-')),output = resolve(root,'report');
  t.after(() => rmSync(root,{recursive:true,force:true}));
  execFileSync('git',['init','-q',root]);
  mkdirSync(output);
  writeFileSync(resolve(root,'a.ts'),"import 'pkg/sub';\nexport const enabled = true;\n");
  writeFileSync(resolve(root,'b.ts'),'export {};\n');
  writeJson(resolve(root,'package.json'),{dependencies:{pkg:'^1'}});
  writeJson(resolve(root,'package-lock.json'),{lockfileVersion:3,packages:{'node_modules/pkg':{version:'1.2.0'}}});
  const script = raw === null ? '' : "require('node:fs').writeFileSync('mutation.json',"+JSON.stringify(raw)+')';
  return {name:'Mutation fixture',root,output,source:['*.ts'],tests:[],commands:[{id:'strength',argv:[process.execPath,'-e',script+';process.exit('+exit+')'],artifacts:['mutation.json'],note:'Fixture producer'}],
    mutation:{format:'stryker',run:'strength',path:'mutation.json'},sampleSeed:'test',scope:'fixture',churnDays:1,limitations:[]};
}
test('collector captures valid outcomes, drops outside mutants and saves both measurements',async t => {
  const config = fixture(t,JSON.stringify(mutations));
  const report = await runAudit(config);
  assert.deepEqual(report.files.find(f => f.path === 'a.ts')?.mutation,measured);
  assert.equal(report.files.find(f => f.path === 'b.ts')?.mutation,null);
  assert.match(report.limitations.join('\n'),/1 mutant.*outside.*inventory/i);
  assert.deepEqual(report.dependencies?.direct[0].imported,{source:1,test:0});
  const log:AuditLog = JSON.parse(readFileSync(resolve(config.root,'.repo-lens/audits.json'),'utf8'));
  assert.deepEqual(log.audits[0].files?.[0].mutation,{killed:1,total:4});
  assert.deepEqual(log.audits[0].dependencies,[{ecosystem:'npm',name:'pkg',version:'1.2.0'}]);
});
for (const [label,raw,exit,reason] of [['missing',null,0,/No fresh mutation artifact/],['failed',JSON.stringify(mutations),1,/mutation comes from a failed/i],['unparsable','{',0,/Mutation import failed/],['invalid schema','{"files":[]}',0,/Mutation import failed/],['missing location',JSON.stringify({files:{'a.ts':{mutants:[{status:'Killed'}]}}}),0,/Mutation import failed/]] as const) {
  test(label+' artifact leaves every file unmeasured',async t => {
    const c = fixture(t,raw,exit);
    writeJson(resolve(c.output,'snapshot.json'),snapshot(c,inventory(c)));
    writeJson(resolve(c.output,'runs.json'),[await captureCommand(c.commands[0],c.root,c.output)]);
    const report = collect(c);
    assert.match(report.limitations.join('\n'),reason);
    assert.ok(report.files.every(f => f.mutation === null));
  });
}
test('empty and invalid-only files stay unmeasured and invalid outcomes never enter the outside count',() => {
  const file = {...storyReport.files[0],path:'a.ts'}, entry = (statuses:readonly string[]) => ({mutants:statuses.map(mutant)});
  const raw = JSON.stringify({files:{'a.ts':entry(['CompileError','Ignored']),'/outside.ts':entry(['Killed','RuntimeError'])}});
  const parsed = parseStryker(raw,'/repo',[file]);
  assert.equal(parsed.data.get('a.ts'),null);
  assert.match(parsed.limitations.join(' '),/1 mutant/);
});
test('configured identity selects the named artifact and changed captured bytes are rejected',async t => {
  const c = fixture(t,JSON.stringify(mutations));
  writeJson(resolve(c.output,'snapshot.json'),snapshot(c,inventory(c)));
  const run = await captureCommand(c.commands[0],c.root,c.output), artifact = run.artifacts[0];
  writeJson(resolve(c.output,'runs.json'),[{...run,artifacts:[{...artifact,sourcePath:'other/mutation.json'}]}]);
  const wrong = collect(c);
  assert.ok(wrong.files.every(f => f.mutation === null));
  assert.match(wrong.limitations.join(' '),/configured source identity/);
  writeJson(resolve(c.output,'runs.json'),[run]);
  writeFileSync(resolve(c.output,artifact.path),'{}');
  assert.throws(() => collect(c),/Evidence hash mismatch/);
});
test('mutation ledger needs a passing producer and a measured denominator',() => {
  const file = {...storyReport.files[0],mutation:measured}, report = {...storyReport,files:[file],mutationRun:'unit'};
  const kind = checkKinds.mutation, check = {kind:'mutation' as const,path:file.path,atLeast:25};
  assert.equal(kind.read(check,report).state,'met');
  assert.equal(kind.read({...check,atLeast:26},report).state,'open');
  assert.equal(kind.read(check,{...report,mutationRun:'regression'}).state,'unmeasured');
  assert.equal(kind.read(check,{...report,files:[{...file,mutation:null}]}).state,'unmeasured');
  for (const atLeast of [0,101]) assert.ok(kind.problem({...check,atLeast},report));
});
test('Changes compares killed shares only across measured sides',() => {
  const file = {path:'x',sha256:'h',lines:null},record = {sourceDigest:'d',commit:'c',generatedAt:'today',findings:null};
  const before = {...record,files:[file]}, after = {...record,files:[{...file,mutation:{killed:1,total:4}}]};
  assert.deepEqual(compareAudits(before,after,[]).files?.mutation,[{path:'x',then:null,now:25,delta:null}]);
  assert.deepEqual(compareAudits(after,{...record,files:[{...file,mutation:{killed:1,total:2}}]},[]).files?.mutation,[{path:'x',then:25,now:50,delta:25}]);
});

test('embedded mutation source must match each inventoried file',() => {
  const files = ['stale.ts','match.ts','legacy.ts'].map(path => ({...storyReport.files[0],path,source:'\nreturn false;'}));
  const entry = {mutants:[mutant('Killed')]};
  const report = {files:{'stale.ts':{...entry,source:'\nreturn true;'},'match.ts':{...entry,source:files[1].source},'legacy.ts':entry}};
  const {data,limitations} = parseStryker(JSON.stringify(report),'/repo',files);
  assert.equal(data.get('stale.ts'),null,'different source must be unmeasured');
  assert.equal(data.get('match.ts')?.killed,1);
  assert.equal(data.get('legacy.ts')?.killed,1);
  assert.match(limitations.join(' '),/1 file.*source/i);
});
