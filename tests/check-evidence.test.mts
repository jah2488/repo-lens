import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,statSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import test,{type TestContext} from 'node:test';
import {runAudit} from '../scripts/audit.mts';
import {inventory,writeJson} from '../scripts/collect.mts';
import {checkKinds} from '../scripts/check-kinds.mts';
import {evaluateGate} from '../scripts/gate-core.mts';
import type {AuditConfig} from '../scripts/model.mts';
import {git} from '../scripts/run.mts';
import {storyReport} from './story-fixture.mts';

function fixture(t:TestContext, options:Partial<AuditConfig> = {}) {
  const root = mkdtempSync(resolve(tmpdir(),'lens-check-')), output = resolve(root,'out');
  t.after(() => rmSync(root,{recursive:true,force:true}));
  git(root,'init','-q');
  writeFileSync(resolve(root,'sample.txt'),'text');
  writeFileSync(resolve(root,'guide.md'),'`sample.txt`');
  git(root,'add','sample.txt','guide.md');
  git(root,'-c','user.name=Fixture','-c','user.email=fixture@example.test','-c','commit.gpgsign=false','commit','-qm','fixture');
  const config:AuditConfig = {root,output,source:['*.txt'],tests:[],docs:['guide.md'],commands:[],scope:'fixture',name:'check',
    sampleSeed:'test',churnDays:1,limitations:[],...options};
  const configPath = resolve(root,'config.json');
  writeJson(configPath,config);
  return {config,check:() => spawnSync(process.execPath,['scripts/audit.mts','check',configPath],{encoding:'utf8'})};
}

test('check takes a failed verdict from captured evidence after the saved report is edited',async t => {
  const {config,check} = fixture(t,{gate:{failedCommands:true},commands:[{id:'broken',argv:[process.execPath,'-e','process.exit(7)'],note:'fixture'}]});
  const report = await runAudit(config);
  const path = resolve(config.output,'report.json');
  writeJson(path,{...report,runs:report.runs.map(r => ({...r,status:'passed',exitCode:0}))});
  const checked = check();
  assert.equal(checked.status,1,'saved report edit hid a failed capture');
  assert.match(checked.stdout,/the saved report is out of date; run collect/i);
  rmSync(path);
  assert.equal(check().status,1,'a saved report is optional');
  for (const [status,exitCode] of [['passed',7],['failed',0]]) {
    writeJson(resolve(config.output,'runs.json'),report.runs.map(r => ({...r,status,exitCode})));
    const invalid = check();
    assert.equal(invalid.status,2);
    assert.match(invalid.stderr,/broken/);
  }
});

test('check rereads a document outside the inventory without publishing the rebuilt audit',async t => {
  const {config,check} = fixture(t,{gate:{unresolvedDocClaims:'any'}});
  await runAudit(config);
  const paths = ['index.html','report.json','evidence/churn.log'].map(p => resolve(config.output,p))
    .concat(['audits.json','blame.json'].map(p => resolve(config.root,'.repo-lens',p)));
  const times = () => paths.map(p => statSync(p,{bigint:true}).mtimeNs);
  const before = times();
  writeFileSync(resolve(config.root,'guide.md'),'`src/missing.ts`');
  const checked = check();
  assert.equal(checked.status,1,'edited doc must fail the gate');
  assert.match(checked.stdout,/src\/missing\.ts/);
  assert.match(checked.stdout,/the saved report is out of date; run collect/i);
  assert.deepEqual(times(),before);
});

test('inventory distinguishes bytes with the same decoded source',t => {
  const {config} = fixture(t);
  const reading = (byte:number) => {
    writeFileSync(resolve(config.root,'sample.txt'),Buffer.from([byte]));
    return inventory(config)[0];
  };
  const first = reading(0x80),second = reading(0x81);
  assert.equal(first.source,second.source);
  assert.notEqual(first.sha256,second.sha256,'0x80 and 0x81 need distinct digests');
});

for (const count of [0,1]) test('failed SARIF invocation preserves '+count+' diagnostic observations',async t => {
  const location = {physicalLocation:{artifactLocation:{uri:'sample.txt'},region:{startLine:1}}};
  const results = Array.from({length:count},() => ({ruleId:'R',message:{text:'fixture'},locations:[location]}));
  const runs = [{tool:{driver:{name:'fixture'}},results},{tool:{driver:{name:'incomplete'}},invocations:[{executionSuccessful:false}]}];
  const {config} = fixture(t,{commands:[{id:'scan',argv:[process.execPath,'-e','console.log('+JSON.stringify(JSON.stringify({runs}))+')'],note:'fixture'}],
    staticAnalysis:[{run:'scan',format:'sarif',scope:['*.txt']}]});
  const report = await runAudit(config);
  assert.equal(report.tools.find(t => t.name === 'scan')?.status,'failed','SARIF execution failed');
  assert.match(report.limitations.join(' '),/scan.*(failed|executionSuccessful)/i);
  assert.equal(report.staticFindings?.length,count);
  const check = {kind:'diagnostics',path:'sample.txt',run:'scan',atMost:count} as const;
  const reading = checkKinds.diagnostics.read(check,report);
  assert.equal(reading.state,'unmeasured');
  if (!count) assert.doesNotMatch(reading.value,/0 diagnostics/);
  if (count) assert.equal(checkKinds.diagnostics.read({...check,atMost:0},report).state,'open');
  const [gate] = evaluateGate(report,{diagnostics:[{run:'scan'}]});
  assert.equal(gate.outcome,count ? 'fail' : 'skipped');
  assert.match(gate.reason,/scan.*(failed|executionSuccessful)/i);
});

for (const name of ['gate.md','gate.json']) test('check refuses a symlink at '+name,async t => {
  const {config,check} = fixture(t);
  await runAudit(config);
  const target = resolve(config.root,'unrelated');
  writeFileSync(target,'untouched');
  symlinkSync(target,resolve(config.output,name));
  const checked = check();
  assert.equal(checked.status,2,name+' symlink accepted');
  assert.match(checked.stderr,new RegExp(name));
  assert.equal(readFileSync(target,'utf8'),'untouched');
});

test('a failed SARIF invocation stays failed when its findings cannot be imported',async t => {
  const sarif = {runs:[{tool:{driver:{name:'fixture'}},invocations:[{executionSuccessful:false}],
    results:[{message:{text:'fixture'},locations:[{physicalLocation:{artifactLocation:{index:0}}}]}]}]};
  const {config} = fixture(t,{commands:[{id:'scan',argv:[process.execPath,'-e','console.log('+JSON.stringify(JSON.stringify(sarif))+')'],note:'fixture'}],
    staticAnalysis:[{run:'scan',format:'sarif'}]});
  const report = await runAudit(config);
  assert.equal(report.tools.find(t => t.name === 'scan')?.status,'failed');
  assert.match(report.limitations.join(' '),/scan.*executionSuccessful/);
  assert.match(report.limitations.join(' '),/indexed/);
});

test('a supplied setup run must survive collection and have a consistent exit code',async t => {
  const {config} = fixture(t);
  const invalid = {...storyReport.runs[0],id:'setup-broken',exitCode:7};
  await assert.rejects(runAudit(config,[invalid]),/setup-broken.*exit code 7/);
});
