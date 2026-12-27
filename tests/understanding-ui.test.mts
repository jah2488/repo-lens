import test from 'node:test';
import assert from 'node:assert/strict';
import { globSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { chromium } from '@playwright/test';
import { render } from '../scripts/audit.mts';
import { buildFileIndex } from '../scripts/insights.mts';
import { compareAudits } from '../scripts/delta-core.mts';
import { receiptKey } from '../scripts/workspace.mts';
import { mapInput } from './map-fixture.mts';
import { buildMap } from '../scripts/map-core.mts';
import { storyReport } from './story-fixture.mts';
import { checkUnderstanding } from './understanding-browser-check.mjs';
const counts = {agent:2,human:0,unknown:0,uncommitted:1};
const files = ['low.txt','current.txt','high.txt'].map(path => ({...storyReport.files[0],path,role:'source' as const}));
const report = {...storyReport,files,runs:[],reads:{committed:false,files:{
  'current.txt':{state:'current' as const,covered:2,readers:['R'],latest:'today'},
  'high.txt':{state:'stale' as const,covered:0,readers:['R'],latest:'yesterday'},
  'low.txt':{state:'none' as const,covered:0,readers:[],latest:null}}},
  provenance:{window:{agent:1,human:0,unknown:0},humansConfigured:false,blame:'unmeasured' as const,files:Object.fromEntries(files.map(f => [f.path,{commits:null,lines:f.path === 'low.txt' ? null : counts}]))}};
const context = createContext({document:{getElementById(){throw Error('bootstrap');},addEventListener(){}},window:{addEventListener(){}}});
assert.throws(() => runInContext(readFileSync('assets/report.js','utf8'),context),/bootstrap/);
test('Understanding orders source files, names missing readings and shows only outstanding browser receipts', () => {
  const helpers = {escape:String,intro:String,fileLink:String,configPath:'/a b/config.json',auditScript:'audit.mts'};
  const html = context.understandingPage({report,index:buildFileIndex(report),pending:1,helpers});
  assert.match(html,/high\.txt[\s\S]*low\.txt[\s\S]*current\.txt/);
  assert.match(html,/2 agent lines in files with a current whole-file read/i);
  assert.match(html,/unmeasured/i);
  assert.match(html,/1 read.*browser/i);
  assert.match(html,/record-reads.*config\.json.*repo-lens-reviews\.json.*--by/);
  const empty = context.understandingPage({report:{...report,reads:null},index:buildFileIndex(report),pending:0,helpers});
  assert.match(empty,/no reads recorded in this repository/i);
  assert.doesNotMatch(empty,/record-reads/);
  const legacy = context.understandingPage({report:{...report,reads:undefined},index:buildFileIndex(report),pending:0,helpers});
  assert.match(legacy,/repository reads were unmeasured/i);
  assert.doesNotMatch(legacy,/0 current|No reads recorded in this repository/);
});
test('Files exposes the numeric agent percentage and Map offers its ranked overlay', () => {
  assert.match(context.agentLinesCell(counts,String),/data-sort="100"/);
  assert.match(context.agentLinesCell(counts,String),/title="[^"]*2 agent[^"]*1 uncommitted/i);
  assert.match(context.agentLinesCell(null,String),/unmeasured/i);
  const work = {innerHTML:'',classList:{toggle(){}}}, main = {querySelector:() => work,addEventListener(){}};
  context.createMapView({main,map:storyReport.map,views:{architecture:{atlas:{nodes:{},routes:{},tables:{}}}},helpers:{escape:String}}).focus('architecture',null);
  assert.match(work.innerHTML,/Agent lines/);
});
test('the browser reminder subtracts individual merged receipts for the same file', () => {
  const first = {path:'same',sha256:'abc',start:1,end:3,recordedAt:'2026-01-01',sourceDigest:'d',commit:'c',rules:'r',outcome:'findings',notes:'n'};
  const second = {...first,end:4}, key = 'repo-lens-reviews:'+report.root;
  const stored = JSON.stringify({version:1,root:report.root,records:[first,second]});
  context.localStorage = {[key]:stored,getItem:(k:string) => k === key ? stored : null};
  const reminder = {innerHTML:'',addEventListener(){}};
  for (const [merged,expected] of [[[first],'1'],[[first,second],'0']] as const) {
    const workspace = context.createReviewWorkspace({...report,readReceiptKeys:merged.map(receiptKey)},{querySelector:() => reminder},String);
    workspace.mountReminder(String);
    assert.equal(reminder.innerHTML,expected);
  }
});
test('Map shares weight source lines and leave incomplete nodes unmeasured',() => {
  const files = {'lib/queue.ts':{commits:null,lines:counts},'lib/schema.ts':{commits:null,lines:{agent:0,human:0,unknown:8,uncommitted:0}}};
  const map = buildMap(mapInput,{...storyReport,provenance:{...report.provenance,files}});
  assert.deepEqual(map.signals.queue.agentLines,{covered:2,total:10});
  assert.equal(map.signals.routes.agentLines,null);
});
test('Evidence states attribution limits and Changes names unmeasured Understanding counts',() => {
  const tools = [{name:'Git provenance',version:'1',status:'measured',detail:'Agent patterns: build-owl. Human patterns: none configured.'}];
  const evidence = context.provenanceSection({...report,tools},String);
  for (const phrase of ['build-owl','No human patterns','1 agent, 0 human, 0 unknown','missing or added by hand','Squash merges','surviving lines']) assert.ok(evidence.includes(phrase),phrase);
  const base = {commit:'head',sourceDigest:'d',generatedAt:'now',findings:null};
  const counts = {current:0,stale:2,partial:1,none:3,agentLines:7,agentLinesRead:0};
  const before = {...base,understanding:counts}, after = {...base,understanding:{...counts,current:2,agentLines:null}};
  const main = {innerHTML:''}, helpers = {escape:String,intro:String,empty:String};
  context.renderChanges(main,{...report,changes:compareAudits(before,after,[])},helpers);
  assert.match(main.innerHTML,/Agent lines · 7 then → unmeasured now/);
  assert.match(main.innerHTML,/Current whole-file reads · 0 then → 2 now/);
  for (const [a,b,expected] of [[base,after,'previous audit'],[before,base,'current audit'],[base,base,'Both audits']] as const) {
    context.renderChanges(main,{...report,changes:compareAudits(a,b,[])},helpers);
    assert.match(main.innerHTML,new RegExp(expected+' had no Understanding snapshot','i'));
  }
});
test('Understanding browser navigation, receipt export, Files sort and Map overlay',async t => {
  const output = mkdtempSync(resolve(tmpdir(),'lens-understanding-ui-'));
  t.after(() => rmSync(output,{recursive:true,force:true}));
  render(report,output);
  const cached = globSync(`${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-mac-*/chrome-headless-shell`).sort().at(-1);
  const browser = await chromium.launch({executablePath:process.env.REPO_LENS_BROWSER ?? cached});
  try { await checkUnderstanding(await browser.newPage(),pathToFileURL(resolve(output,'index.html')).href); }
  finally { await browser.close(); }
});
