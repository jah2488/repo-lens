import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { createContext, runInContext } from 'node:vm';
import { runAudit } from '../scripts/audit.mts';
import { compareAudits } from '../scripts/delta-core.mts';
import type { Report, AuditConfig, AuditRecord, GateConfig, ConventionResult, FixState } from '../scripts/model.mts';
import { fix } from './story-fixture.mts';
import { evaluateGate, gateExitCode, gateMarkdown } from '../scripts/gate-core.mts';
import { storyReport } from './story-fixture.mts';

test('only enabled conditions contribute to the build verdict', () => {
  const results = evaluateGate(storyReport,{failedCommands:true,regressedFixes:true,undeclaredImports:false});
  assert.deepEqual(results.map(r => [r.condition,r.outcome]).sort(),[['failedCommands','fail'],['regressedFixes','skipped']]);
  assert.match(results.find(r => r.condition === 'failedCommands')!.items.join(' '),/regression/);
  assert.equal(gateExitCode(results),1);
  assert.equal(gateExitCode(results.filter(r => r.outcome === 'skipped')),0);
  const md = gateMarkdown(storyReport,results);
  assert.match(md,/^# .+\n+0 passed, 1 failed, 1 skipped/);
  assert.ok(md.indexOf('failedCommands') < md.indexOf('regressedFixes'));
  assert.ok(md.trimEnd().endsWith(storyReport.generatedAt));
});

const previous: AuditRecord = {sourceDigest:'prior',commit:'then',generatedAt:'yesterday',findings:[],conventions:[],dependencies:[],upkeep:{orphans:0,unresolvedDocClaims:0}};
const changes = (before:Partial<AuditRecord> = {}, after:Partial<AuditRecord> = {}) => compareAudits({...previous,...before},{...previous,...after},[]);
const result = (gate:GateConfig, fields:Partial<Report> = {}) => evaluateGate({...storyReport,...fields},gate)[0];
const outcome = (expected:string,gate:GateConfig,fields:Partial<Report> = {}, evidence?:RegExp) => {
  const row = result(gate,fields);
  assert.equal(row.outcome,expected,row.reason);
  if (evidence) assert.match([row.reason,...row.items].join(' '),evidence);
};
test('fix gates use active observations at this snapshot and name unknown IDs', () => {
  const ledger = (state:FixState,sourceDigest=storyReport.sourceDigest) => ({path:'ledger',committed:true,untracked:[],fixes:[{
    ...fix('F',{kind:'review'},{history:[{state,sourceDigest,value:'test',commit:'c',observedAt:'now'}]}),sinceCommit:[]}]});
  for (const gate of [{regressedFixes:true},{openFixes:['F']}]) {
    outcome('skipped',gate,{},/ledger/i);
    outcome('skipped',gate,{fixes:ledger('unmeasured')},/F/);
    outcome('skipped',gate,{fixes:ledger('met','stale')},/F/);
    outcome('pass',gate,{fixes:ledger('met')});
    outcome('fail',gate,{fixes:ledger('regressed')},/F/);
  }
  outcome('fail',{openFixes:['F','missing']},{fixes:ledger('open')},/missing/);
  const measured = ledger('open'), missing = {...ledger('unmeasured').fixes[0],id:'gap'};
  outcome('pass',{regressedFixes:true},{fixes:{...measured,fixes:[...measured.fixes,missing]}},/gap.*unmeasured/);
  outcome('skipped',{regressedFixes:true},{fixes:{...measured,fixes:[]}},/no live fix/i);
  outcome('pass',{regressedFixes:true},{fixes:measured});
  outcome('skipped',{openFixes:['missing']},{fixes:ledger('met')},/missing/);
});
test('fresh findings require both reviews and meet the configured severity', () => {
  const item = {...storyReport.review!.principles[0],severity:'medium' as const,state:'source-supported' as const};
  const fields = {changes:changes({},{findings:[item]})};
  outcome('fail',{newFindings:'medium'},fields,/P1.*Route/);
  outcome('pass',{newFindings:'high'},fields);
  outcome('skipped',{newFindings:'low'},{},/previous audit/i);
  outcome('skipped',{newFindings:'low'},{changes:changes({findings:null})},/previous.*review|review.*previous/i);
  outcome('skipped',{newFindings:'low'},{review:null,...fields},/review/i);
});
test('confirmed live conventions need readings and comparable counts', () => {
  const rule = {id:'R',status:'confirmed' as const,detector:{kind:'judged' as const},example:{path:'x',line:1},concern:'x',statement:'x'};
  const conventions = (deviants:number|null,unscanned:string[]=[]) => {
    const common = {id:'R',unscanned,note:''};
    const measured:ConventionResult = deviants === null ? {...common,state:'unmeasured',conforming:null,deviants:null} :
      {...common,state:'measured',conforming:1,deviants:Array.from({length:deviants},()=>rule.example)};
    return {rules:[rule],results:[measured],path:'rules',committed:true};
  };
  const any = {conventionDeviants:'any'} as const, rise = {conventionDeviants:'rise'} as const;
  const compared = (then:number|null,now:number) => changes({conventions:[{id:'R',deviants:then}]},{conventions:[{id:'R',deviants:now}]});
  outcome('skipped',any,{},/convention/i);
  outcome('skipped',any,{conventions:conventions(null)},/R/);
  outcome('skipped',any,{conventions:conventions(0,['gap.ts'])},/R.*unscanned/i);
  outcome('fail',any,{conventions:conventions(1,['gap.ts'])},/R.*1/);
  outcome('pass',any,{conventions:conventions(0)});
  for (const inactive of [{...rule,status:'proposed' as const},{...rule,retired:'done'}])
    outcome('skipped',any,{conventions:{...conventions(1),rules:[inactive]}},/no confirmed conventions/i);
  outcome('fail',rise,{conventions:conventions(2,['gap.ts']),changes:compared(1,2)},/R.*1.*2/);
  outcome('pass',rise,{conventions:conventions(1),changes:compared(1,1)});
  outcome('skipped',rise,{conventions:conventions(1)},/previous audit/i);
  for (const comparison of [changes(),compared(null,1)])
    outcome('skipped',rise,{conventions:conventions(1),changes:comparison},/previous|unmeasured/i);
});
test('upkeep gates preserve missing readings and name affected paths and claims', () => {
  const orphans = {candidates:[{path:'x.ts',reason:'unused'}],entries:0,unscanned:[]};
  const docs = {excluded:0,files:['guide'],claims:[{doc:'guide',line:4,text:'x.ts',kind:'path' as const,resolves:false}]};
  for (const [gate,field] of [[{orphanCandidates:'rise'},'orphans'],[{unresolvedDocClaims:'rise'},'unresolvedDocClaims']] as const) {
    const reading = (n:number|null) => ({upkeep:{orphans:0,unresolvedDocClaims:0,[field]:n}});
    outcome('skipped',gate,{docs,orphans},/previous audit/i);
    outcome('skipped',gate,{docs,orphans,changes:changes(reading(null),reading(1))},/unmeasured|previous/i);
    outcome('skipped',gate,{changes:changes()},/unmeasured/i);
    outcome('fail',gate,{docs,orphans,changes:changes(reading(0),reading(1))},/x.ts/);
    outcome('pass',gate,{docs,orphans,changes:changes(reading(1),reading(1))});
  }
  outcome('fail',{unresolvedDocClaims:'any'},{docs},/guide:4.*x.ts/);
  outcome('skipped',{unresolvedDocClaims:'any'},{docs:{...docs,claims:[]}},/no.*claims/i);
  outcome('skipped',{unresolvedDocClaims:'any'},{docs:null},/unmeasured/i);
});
test('dependency gates distinguish measured imports, package group and new declarations', () => {
  const dep = {ecosystem:'npm' as const,name:'x',group:'runtime' as const,declared:'1',resolved:null,imported:{source:0,test:1}};
  const deps = {direct:[dep],undeclared:[],aliases:[],transitive:null,importsComplete:true};
  const comparison = changes({},{dependencies:[{...dep,version:null}]});
  const added = {unimportedDependencies:true}, undeclared = {undeclaredImports:true};
  outcome('skipped',undeclared,{},/unmeasured/i);
  outcome('skipped',undeclared,{dependencies:{...deps,importsComplete:false}},/scan/i);
  outcome('pass',undeclared,{dependencies:deps});
  outcome('fail',undeclared,{dependencies:{...deps,undeclared:[{specifier:'missing/pkg',files:1,example:{path:'src',line:3}}]}},/missing/);
  outcome('fail',added,{dependencies:deps,changes:comparison},/x/);
  for (const d of [{...dep,group:'dev' as const},{...dep,imported:{source:1,test:0}}])
    outcome('pass',added,{dependencies:{...deps,direct:[d]},changes:comparison});
  outcome('pass',added,{dependencies:deps,changes:changes()});
  outcome('skipped',added,{dependencies:deps},/previous audit/i);
  outcome('skipped',added,{dependencies:deps,changes:changes({dependencies:null})},/unmeasured/i);
  outcome('skipped',added,{dependencies:{...deps,direct:[{...dep,imported:null}]},changes:comparison},/x/);
});
test('diagnostics need a completed adapter and command and respect rule and run identity', () => {
  const run = {...storyReport.runs[0],id:'scan'}, tool = {...storyReport.tools[0],name:'scan'};
  const fields = {runs:[run],tools:[tool],staticFindings:[{tool:'engine',runId:'scan',rule:'R',severity:'error',message:'x',locations:[{path:'a.ts',line:7}]}]};
  const gate = {diagnostics:[{run:'scan'}]};
  outcome('fail',gate,fields,/R.*a.ts:7/);
  outcome('fail',gate,{...fields,tools:[tool,{...tool,status:'unmeasured'}]},/R.*a.ts:7/);
  outcome('pass',{diagnostics:[{run:'scan',rule:'other'}]},fields);
  for (const patch of [{runs:[]},{tools:[]},{tools:[{...tool,status:'unmeasured'}]},{runs:[{...run,status:'failed' as const}]},{staticFindings:undefined}])
    outcome('skipped',gate,{...fields,...patch},/scan/);
});
test('failed commands count configured IDs and preserve skipped or missing commands', () => {
  const gate = {failedCommands:true};
  const fields = {commandIds:['unit']};
  outcome('pass',gate,fields);
  outcome('skipped',gate,{commandIds:[]},/no.*commands/i);
  outcome('skipped',gate,{commandIds:['absent']},/absent/);
  for (const status of ['skipped','blocked'] as const)
    outcome(status === 'blocked' ? 'fail' : 'skipped',gate,{...fields,runs:[{...storyReport.runs[0],status}]},/unit/);
});

test('check verifies capture identity and agrees with the browser on a fresh report', async t => {
  const root = mkdtempSync(resolve(tmpdir(),'lens-gate-'));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const git = (...args:string[]) => execFileSync('git',['-C',root,...args]);
  git('init','-q');
  const source = resolve(root,'sample.txt');
  writeFileSync(source,'one'); git('add','sample.txt'); git('-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','-qm','fixture');
  const config:AuditConfig = {root,source:['*.txt'],tests:[],commands:[],gate:{regressedFixes:true,failedCommands:true},scope:'fixture',name:'gate',limitations:[],
    sampleSeed:'test',churnDays:1,output:resolve(root,'out')};
  const check = (cfg:AuditConfig) => {
    const path = resolve(root,'config.json'); writeFileSync(path,JSON.stringify(cfg));
    return spawnSync(process.execPath,['scripts/audit.mts','check',path],{encoding:'utf8'});
  };
  const missing = check(config);
  assert.equal(missing.status,2,missing.stderr); assert.match(missing.stderr,/run first/i);
  await runAudit(config);
  const read = (name:string) => readFileSync(resolve(config.output,name),'utf8');
  const skipped = check(config);
  assert.equal(skipped.status,0,skipped.stderr); assert.equal(skipped.stdout,read('gate.md'));
  assert.match(skipped.stdout,/0 passed, 0 failed, 2 skipped/);
  const html = read('index.html'), bundle = html.match(/<script>([\s\S]+?)<\/script>/)![1];
  const embedded = JSON.parse(html.match(/id="report-data">([^<]+)<\/script>/)![1]);
  const stop = Error('DOM bootstrap'), browser = createContext({document:{addEventListener(){},getElementById(){throw stop;}},window:{addEventListener(){}}});
  assert.throws(()=>runInContext(bundle,browser),e => e === stop);
  browser.fixture = embedded;
  assert.deepEqual(JSON.parse(runInContext('JSON.stringify(RepoLensGate.evaluateGate(fixture,fixture.gate))',browser)),JSON.parse(read('gate.json')));
  assert.match(browser.gateSection(embedded,String),/regressedFixes.*skipped/s);
  const mismatch = check({...config,gate:{openFixes:['new']}});
  assert.equal(mismatch.status,2); assert.match(mismatch.stderr,/configuration/i);
  const original = read('report.json');
  for (const field of ['sourceDigest','configDigest','commit']) {
    writeFileSync(resolve(config.output,'report.json'),JSON.stringify({...JSON.parse(original),[field]:'other'}));
    assert.equal(check(config).status,0,field);
  }
  writeFileSync(resolve(config.output,'report.json'),JSON.stringify({...JSON.parse(original),gate:{}}));
  const edited = check(config);
  assert.equal(edited.status,0);
  assert.match(edited.stdout,/saved report is out of date/);
  writeFileSync(resolve(config.output,'report.json'),original);
  writeFileSync(source,'two');
  const stale = check(config); assert.equal(stale.status,2); assert.match(stale.stderr,/source changed/i);
  const fail = {...config,output:resolve(root,'fail'),commands:[{id:'broken',note:'intentional failure',argv:[process.execPath,'-e','process.exit(7)']}]};
  await runAudit(fail);
  const failed = check(fail); assert.equal(failed.status,1); assert.match(failed.stdout,/broken/);
  const ledgerPath = resolve(root,'.repo-lens/fixes.json');
  mkdirSync(resolve(root,'.repo-lens'),{recursive:true});
  writeFileSync(ledgerPath,JSON.stringify({version:1,fixes:[fix('F-command',{kind:'command',run:'verify'})]}));
  const tracked = {...config,gate:{regressedFixes:true},output:resolve(root,'before'),commands:[{id:'verify',note:'fixture',argv:[process.execPath,'-e',
    "process.exit(require('node:fs').readFileSync('sample.txt','utf8') === 'two' ? 0 : 1)"]}]};
  await runAudit(tracked);
  const passed = check(tracked);
  assert.equal(passed.status,0); assert.match(passed.stdout,/1 passed, 0 failed, 0 skipped/);
  writeFileSync(source,'three');
  const next = {...tracked,output:resolve(root,'after')};
  await runAudit(next);
  const regressed = check(next);
  assert.equal(regressed.status,1); assert.match(regressed.stdout,/F-command \(regressed\)/);
  const off = {...config,gate:undefined,output:resolve(root,'off')};
  await runAudit(off);
  const disabled = check(off); assert.equal(disabled.status,0); assert.match(disabled.stdout,/No gate conditions are configured\./);
});

test('Markdown puts failures and their items before skips and the single pass line', () => {
  const rows = evaluateGate({...storyReport,dependencies:{direct:[],undeclared:[],aliases:[],importsComplete:true,transitive:null}},
    {failedCommands:true,regressedFixes:true,undeclaredImports:true});
  const md = gateMarkdown(storyReport,rows);
  assert.match(md,/^# Repo Lens gate\n\n1 passed, 1 failed, 1 skipped\n\n## failedCommands\n\n- regression \(failed\)\n\n## Skipped\n\n- regressedFixes: No fix ledger in this audit\.\n\nPassed: undeclaredImports\n\nCommit /);
  assert.ok(md.trimEnd().endsWith(storyReport.generatedAt));
});
