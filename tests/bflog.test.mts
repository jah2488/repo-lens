import {architectureFixture} from './architecture-fixture.mts';
import test,{type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {git} from '../scripts/run.mts';
import {runAudit,validateConfig} from '../scripts/audit.mts';
import {measurementPlan} from '../scripts/live.mts';
import {evaluateGate} from '../scripts/gate-core.mts';
import {summarizeHistory} from '../scripts/history-core.mts';
import {fileCountEvidence} from '../scripts/measurement-state.mts';
import type {AuditConfig,Report} from '../scripts/model.mts';
import {bflogScope,reports} from '../scripts/bflog.mts';
import {analyzeJavaScript} from '../scripts/js-metrics.mts';

const result = (...paths:string[]) => ({ruleId:'args',message:{text:'bad call'},locations:paths.map(uri=>({physicalLocation:{artifactLocation:{uri}}}))});
const sarif = {runs:[{tool:{driver:{name:'driver',version:'v3'}},properties:{skipped:['b.rake']},results:[result('outside.rb','a.rake'),result('outside.rb')]}]};
function fixture(t:TestContext,line=1,exit=0):AuditConfig {
  const root = mkdtempSync(resolve(tmpdir(),'repo-lens-')), output = resolve(root,'out'), bflog = resolve(root,'fake');
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  git(root,'init','-q');
  for (const path of ['a.rake','b.rake','c.py']) writeFileSync(resolve(root,path),'x');
  git(root,'add','a.rake','c.py');
  git(root,'-c','user.name=Fixture','-c','user.email=test@example.org','-c','commit.gpgsign=false','commit','-qm','test');
  const unused = {version:'v1',skipped:['b.rake'],findings:['a.rake:1','a.rake:'+line,'outside.rb:99'].map(evidence=>({class:'Check by hand',symbol:'foo',evidence}))};
  const copy = (path:string)=>({path,line:1,endLine:1});
  const code = {version:'code/2',skipped:['b.rake'],functions:[{...copy('a.rake'),name:'work',column:1,cyclomatic:8,cognitive:5,codeLines:1,tokens:17,parameters:3,score:7,assignments:2,branches:3,calls:6}],
    duplicates:[['a.rake','outside.rb'],['a.rake','a.rake','outside.rb'],Array(40).fill('a.rake')].map((paths,i)=>({mass:50+i,identical:true,locations:paths.map(copy)}))};
  writeFileSync(bflog,'#!/usr/bin/env node\nconsole.log(JSON.stringify('+JSON.stringify({...architectureFixture('a.rake','c.py'),unused,calls:sarif,inputs:sarif,'--json':code})+'[process.argv[2]]));process.exitCode=process.argv[2]==="paths"?2:'+exit,{mode:0o755});
  return {root,output,bflog,source:['*.rake','*.py'],tests:[],commands:[],scope:'test',name:'test',sampleSeed:'x',churnDays:1,limitations:[]};
}
const rows = (r:Report)=>r.tools.filter(t=>t.family==='static');
const unused = 'bflog-unused';
test('reserved IDs and program validation',t=>{
  const config = fixture(t);
  for (const id of [unused,'bflog-calls','bflog-inputs','bflog-code','bflog-deps','bflog-purity','bflog-paths','bflog-cohesion']) assert.throws(()=>validateConfig({...config,commands:[{id,argv:['x'],note:''}]}),/reserved/);
  assert.throws(()=>validateConfig({...config,bflog:''}),/bflog/);
});
test('language selection, NUL list, live plan and page runs',async t=>{
  const config = fixture(t), report = await runAudit(config);
  assert.deepEqual(report.runs.map(r=>r.id),[unused,'bflog-calls','bflog-inputs','bflog-code','bflog-deps','bflog-purity','bflog-paths','bflog-cohesion']);
  for (const run of report.runs.slice(0,3)) {
    const list = run.command[4];
    assert.deepEqual(run.command,[config.bflog,run.id.slice(6),'--json','--also',resolve(config.output,list),'.']);
    assert.equal(readFileSync(list,'utf8'),'b.rake\0');
    assert.equal(measurementPlan(config,'a.rake','static-'+run.id,config.output,report.files).id,run.id);
  }
  assert.deepEqual(report.runs[3].command,[config.bflog,'--json','--mass','50','--also',resolve(config.output,'bflog-also'),'.']);
  assert.match(readFileSync(resolve(config.output,'index.html'),'utf8'),/"staticRuns":\["bflog-unused","bflog-calls","bflog-inputs"\]/);
  assert.equal(report.architecture?.paths?.status,'failed');
  assert.deepEqual(report.runs.slice(4).map(r=>r.command),['deps','purity','paths','cohesion'].map(key=>[config.bflog,key,'--json','--also',resolve(config.output,'bflog-also'),'.']));
  assert.equal(rows(report).length,3);
  assert.equal(report.architecture?.purity?.status,'measured');
  const py = await runAudit({...config,source:['*.py'],output:resolve(config.root,'py')});
  assert.deepEqual(py.runs.map(r=>r.command),[[config.bflog,'unused','--json','.'],[config.bflog,'--json','--mass','50','.']]);
});
for (const missing of [true,false]) test('inv_countNeedsPass '+(missing?'missing':'failed'),async t=>{
  const config = fixture(t,1,2);
  const report = await runAudit(missing?{...config,bflog:config.bflog+'-missing'}:config);
  assert.equal(rows(report).length,3);
  assert.equal(fileCountEvidence(report,'a.rake').diagnostics.value,null);
  assert.deepEqual(report.staticFindings,[]);
  assert.equal(fileCountEvidence(report,'a.rake').duplication.value,null);
  if (!missing) assert.match(rows(report)[0].detail,/exit 2/);
  if (missing) {
    assert.ok(rows(report).every(row=>row.status==='unmeasured' && /not installed/.test(row.detail)));
    assert.ok(!report.limitations.some(l=>l.includes('bflog')));
  }
});
test('inv_skippedIsUnmeasured and measured zeros',async t=>{
  const config = fixture(t);
  for (const name of ['types.d.ts','unused.txt']) writeFileSync(resolve(config.root,name),'');
  const report = await runAudit({...config,source:[...config.source,'*.ts','*.txt']});
  const file = (path:string)=>report.files.find(f=>f.path===path)!;
  assert.equal(file('b.rake').functions,null);
  assert.equal(file('unused.txt').functions,null);
  assert.deepEqual(file('types.d.ts').functions,[]);
  assert.ok(!report.limitations.some(l=>l.includes('types.d.ts')));
  assert.ok(report.limitations.some(l=>l.includes('b.rake')));
  assert.deepEqual(file('c.py').functions,[]);
  assert.deepEqual(file('a.rake').functions,[{name:'work',line:1,endLine:1,complexity:8,cognitive:5,nloc:1,tokens:17,parameters:3,bflog:{score:7,assignments:2,branches:3,calls:6}}]);
  assert.deepEqual(report.duplicates?.map(g=>[g.mass,g.locations.length]),[[52,40],[51,2]]);
  assert.equal(fileCountEvidence(report,'a.rake').duplication.value,2);
  assert.equal(fileCountEvidence(report,'c.py').duplication.value,0);
  assert.equal(fileCountEvidence(report,'b.rake').duplication.value,null);
  const point = summarizeHistory(report,config,{id:'a',committedAt:'',sampledAt:'',reportDirectory:'',reportHref:'',elapsedMs:1,policies:{}});
  assert.equal(point.metrics.bflog.value,7);
  assert.deepEqual(rows(report).map(row=>row.paths),[['a.rake','c.py'],['a.rake'],['a.rake']]);
  assert.equal(fileCountEvidence(report,'b.rake').diagnostics.value,null);
  assert.equal(fileCountEvidence(report,'c.py').diagnostics.value,0);
  const gate = (rule:string)=>evaluateGate(report,{diagnostics:[{run:unused,rule}]})[0].outcome;
  assert.equal(gate('Check by hand'),'fail');
  assert.equal(gate('other'),'skipped');
  const metric = summarizeHistory(report,config,{id:'a',committedAt:'',sampledAt:'',reportDirectory:'',reportHref:'',elapsedMs:1,policies:{}}).metrics.diagnostics;
  assert.equal(metric.state,'partial');
  assert.match(metric.basis,/bflog-unused.*v1.*bflog-calls.*v3/);
});

test('inv_nothingVanishes and inv_keptIsAudited across static adapters',async t=>{
  const config = fixture(t);
  const report = await runAudit({...config,commands:[{id:'lint',argv:[config.bflog!,'calls'],note:''}],staticAnalysis:[{run:'lint',format:'sarif'}]});
  assert.equal(report.staticFindings?.length,5);
  for (const f of report.staticFindings!) {
    assert.deepEqual(f.locations,[{path:'a.rake',line:1}]);
    assert.equal(f.tool,f.runId==='lint'?'driver':'bflog');
    if (f.runId===unused) assert.equal(f.severity,'note');
  }
  assert.equal(report.limitations.filter(l=>/1 .*outside the inventory were dropped/.test(l)).length,4);
  assert.ok(rows(report).every(row=>/zero/i.test(row.detail)));
});
test('inv_rejectedShowsNothing',async t=>{
  const report = await runAudit(fixture(t,99));
  assert.match(rows(report).find(row=>row.name===unused)?.detail ?? '',/Invalid analyzer location/);
  assert.ok(!report.staticFindings?.some(f=>f.runId===unused));
  assert.equal(fileCountEvidence(report,'c.py').diagnostics.value,null);
});
test('installed bflog',async t=>{
  const config = fixture(t);
  if (spawnSync('bflog',['--help'],{cwd:config.root}).error?.message.includes('ENOENT')) return t.skip('missing');
  const report = await runAudit({...config,bflog:undefined});
  assert.deepEqual(Object.values(report.architecture??{}).map(p=>p.status),Array(4).fill('measured'));
  assert.deepEqual(rows(report).map(row=>row.status),['passed','passed','passed']);
});
test('excluded and external paths cannot invalidate inventory evidence',async t=>{
  const config = fixture(t);
  const input = {runs:[{...sarif.runs[0],results:[result('a.rake','../external.rb'),result('node_modules/lib.rb')]}]};
  const report = await runAudit({...config,commands:[{id:'lint',argv:[process.execPath,'-e','console.log('+JSON.stringify(JSON.stringify(input))+')'],note:''}],staticAnalysis:[{run:'lint',format:'sarif'}]});
  assert.deepEqual(report.staticFindings?.find(f=>f.runId==='lint')?.locations,[{path:'a.rake',line:1}]);
});
test('missing bflog leaves exported trees auditable',async t=>{
  const config = fixture(t);
  const root = mkdtempSync(resolve(tmpdir(),'repo-lens-export-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  writeFileSync(resolve(root,'a.py'),'x');
  const report = await runAudit({...config,root,bflog:resolve(root,'missing')});
  assert.equal(rows(report)[0].status,'unmeasured');
});
test('absence leaves unrelated command and snapshot status intact',async t=>{
  const config = fixture(t);
  const report = await runAudit({...config,bflog:resolve(config.root,'missing'),commands:[{id:'suite',argv:[process.execPath,'-v'],note:''}]});
  assert.equal(report.architecture?.deps?.status,'unmeasured');
  const point = summarizeHistory(report,config,{id:'a',committedAt:'',sampledAt:'',reportDirectory:'',reportHref:'',elapsedMs:1,policies:{}});
  assert.equal(point.status,'captured');
  assert.equal(report.runs.some(r=>r.status==='blocked'),false);
});
for (const [path,outcome] of [['c.py','pass'],['gone.py','skipped']] as const) test('a gate over findings outside the audit: '+path,async t=>{
  const config = fixture(t), input = JSON.stringify({runs:[{...sarif.runs[0],results:[result(path)]}]});
  const report = await runAudit({...config,source:['*.rake'],commands:[{id:'lint',argv:[process.execPath,'-e','console.log('+JSON.stringify(input)+')'],note:''}],staticAnalysis:[{run:'lint',format:'sarif'}]});
  assert.equal(evaluateGate(report,{diagnostics:[{run:'lint'}]})[0].outcome,outcome);
});

test('a file that one tool skipped has no measured count of diagnostics',()=>{
  const tool = (name:string,more:object)=>({name,version:'1',status:'passed',detail:'',family:'static',...more});
  const report = {clones:[],staticFindings:[],tools:[tool('bflog-unused',{paths:[],skippedPaths:['a.min.rb']}),tool('bflog-calls',{paths:['a.min.rb']})]};
  assert.equal(fileCountEvidence(report as unknown as Report,'a.min.rb').diagnostics.state,'partial');
});
test('bflog inputs does not read tests, so it measures none',()=>{
  const files = [{path:'spec/a_spec.rb',role:'test'},{path:'lib/a.rb',role:'source'}] as unknown as Report['files'];
  const empty = {runs:[{properties:{skipped:[]},tool:{driver:{version:'bflog/1'}}}]};
  const paths = (run:string)=>bflogScope(empty,reports.find(r=>r.run===run)!,files).paths;
  assert.deepEqual(paths('bflog-inputs'),['lib/a.rb']);
  assert.deepEqual(paths('bflog-calls'),['spec/a_spec.rb','lib/a.rb']);
});
test('a snapshot without function measurements does not count zero functions',()=>{
  const count = (functions:unknown[]|null)=>summarizeHistory(
    {files:[{path:'a.rb',sha256:'x',role:'source',coverage:null,functions,churn:null}],tools:[],runs:[],clones:[],duplicates:[]} as unknown as Report,
    {commands:[],source:[]} as unknown as AuditConfig,{policies:{}} as Parameters<typeof summarizeHistory>[2]).functions;
  assert.deepEqual([count(null),count([])],[null,0]);
});
test('a function name taken from source text stays short',()=>{
  const key = '`'+('x'.repeat(4000)+'\n').repeat(9)+'`';
  const [fn] = analyzeJavaScript('a.ts','const o = { ['+key+']: () => 1 };\n');
  assert.ok(fn!.name.length<=500,String(fn!.name.length));
});
test('bflog reads Blood, so its files are measured',()=>{
  const files = [{path:'a.blood',role:'source'}] as unknown as Report['files'];
  assert.deepEqual(bflogScope({version:'bflog/1',skipped:[]},reports[0],files).paths,['a.blood']);
});
test('a tracked file that was deleted and not committed is left out of the audit',async t=>{
  const config = fixture(t);
  rmSync(resolve(config.root,'c.py'));
  const report = await runAudit(config);
  assert.deepEqual(report.files.map(f=>f.path),['a.rake','b.rake']);
});
