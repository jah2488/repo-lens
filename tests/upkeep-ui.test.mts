import test from 'node:test';
import assert from 'node:assert/strict';
import { globSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { chromium } from '@playwright/test';
import { render } from '../scripts/audit.mts';
import { compareAudits } from '../scripts/delta-core.mts';
import { storyReport } from './story-fixture.mts';
import { checkUpkeep } from './upkeep-browser-check.mjs';

const report = {...storyReport,runs:[],orphans:{entries:1,unscanned:['unknown.py'],candidates:['lib/orphan.ts','app/routes.ts'].map(path => ({path,reason:'No inbound import'}))},
  tools:[{name:'project-check',family:'static' as const,format:'unused-exports' as const,status:'passed',version:'1',detail:''}],
  staticFindings:[{tool:'Repository dead-code check',runId:'project-check',format:'unused-exports' as const,rule:'unused',message:'exportedThing',severity:'warning',locations:[{path:'app/routes.ts',line:2}]}],
  docs:{excluded:3,files:['README.md','app/routes.ts'],claims:[
    {doc:'README.md',line:7,kind:'path' as const,text:'removed.txt',resolves:false},
    {doc:'app/routes.ts',line:2,kind:'npm-script' as const,text:'npm run <bad>',resolves:false},
    {doc:'README.md',line:1,kind:'path' as const,text:'good.txt',resolves:true}]}};
const context = createContext({document:{getElementById(){throw Error('bootstrap');}}});
assert.throws(() => runInContext(readFileSync('assets/report.js','utf8'),context),/bootstrap/);
const escape = (s:unknown) => String(s).replaceAll('<','&lt;');
const helpers = {escape,intro:String,empty:String,fileLink:(path:string) => '<a>'+escape(path)+'</a>',
  sourceButton:(path:string,{line,label}:{line?:number;label?:string} = {}) => '<button>'+escape(label ?? path+':'+line)+'</button>',
  coverageCell:(v:{covered:number;total:number}|undefined) => v ? (100*v.covered/v.total)+'%' : 'Unmeasured'};
test('Dead code lists sorted candidates, available readings, named diagnostics and scan limits', () => {
  const main = {innerHTML:''};
  context.renderUpkeep(main,{...report,runs:storyReport.runs,coverageRun:'unit'},helpers);
  assert.match(main.innerHTML,/<a>app\/routes.ts<\/a>.*4.*50%[\s\S]*<a>lib\/orphan.ts<\/a>.*Unmeasured/i);
  for (const label of ['1 entry point','unknown.py','project-check','exportedThing','dynamic','HTML']) assert.ok(main.innerHTML.includes(label),label);
  context.renderUpkeep(main,{...report,orphans:null,tools:[]},helpers);
  assert.match(main.innerHTML,/No unused-export analysis was configured for this run/);
  assert.doesNotMatch(main.innerHTML,/<table|exportedThing/);
  const legacy = {...report,orphans:undefined,tools:[{...report.tools[0],format:undefined,detail:'1 diagnostics imported from unused-exports. Raw command and log are in Evidence.'}],
    staticFindings:report.staticFindings.map(f => ({...f,format:undefined}))};
  context.renderUpkeep(main,legacy,helpers);
  assert.match(main.innerHTML,/exportedThing/);
  context.renderUpkeep(main,{...report,tools:[{...report.tools[0],status:'failed',detail:'0 diagnostics imported from unused-exports.'}],staticFindings:[]},helpers);
  assert.match(main.innerHTML,/failed/i);
  assert.doesNotMatch(main.innerHTML,/0 diagnostics|no unused-export analysis/i);
});
test('Unused code groups long lists in review order and keeps custom entries',()=>{
  const main = {innerHTML:''};
  const rules = ['Check by hand','Only tests use it','Nothing uses it'];
  const items = Array.from({length:475},(_,i)=>({...report.staticFindings[0],tool:'bflog',rule:rules[i%3],message:rules[i%3]+': symbol'+i}));
  context.renderUpkeep(main,{...report,staticFindings:[...items,...report.staticFindings]},helpers);
  assert.match(main.innerHTML,/Unused code[^]*Nothing uses it \(158\)[^]*Only tests use it \(158\)[^]*Check by hand \(159\)/);
  assert.doesNotMatch(main.innerHTML,/Nothing uses it: /);
  for (const label of ['<th>Name</th>','476 places','symbol474','exportedThing']) assert.ok(main.innerHTML.includes(label));
});
test('missing bflog shows no list counts',()=>{
  const main = {innerHTML:''};
  context.renderUpkeep(main,{...report,tools:[{...report.tools[0],name:'bflog-unused',status:'unmeasured',detail:'bflog is not installed.'}],staticFindings:[]},helpers);
  assert.match(main.innerHTML,/not installed/);
  assert.doesNotMatch(main.innerHTML,/Nothing uses it \(0\)/);
});
test('live diagnostics offer applicable missing and skipped runs by name',()=>{
  const tools = ['bflog-unused','bflog-calls','bflog-inputs'].map((name,i)=>({name,family:'static',status:'unmeasured',paths:i ? ['file.rb'] : ['file.py','file.rb']}));
  const signals = (path:string)=>context.signalsCard({path,signals:[],coverage:null,commits:null,weekly:null,flog:null,rubyFlog:null,diagnostics:null},
    {escape},{agent:null,staticRuns:tools.map(t=>t.name),staticTools:tools});
  assert.doesNotMatch(signals('file.py'),/static-bflog-calls/);
  assert.match(signals('file.rb'),/>Fetch bflog-inputs</);
});
test('Evidence renders unresolved claims with source jumps only inside inventory', () => {
  const html = context.documentationSection(report,helpers);
  assert.match(html,/3 checked.*1 resolving.*2 not resolving/);
  assert.match(html,/3 path tokens excluded/);
  const empty = context.documentationSection({...report,docs:{...report.docs,claims:[]}},helpers);
  assert.match(empty,/no claims were checked.*unmeasured/i);
  assert.match(html,/README.md.*7.*path.*removed.txt/);
  assert.match(html,/<button>[^<]*2<\/button>/);
  assert.doesNotMatch(html,/good.txt|<bad>|<button>README/);
  assert.match(context.documentationSection({...report,docs:null},helpers),/unmeasured|no .*doc/i);
});
test('Upkeep comparisons label missing snapshots and unmeasured counts on each side', () => {
  const rec = {commit:'c',generatedAt:'today',sourceDigest:'d',findings:null};
  const main = {innerHTML:''};
  for (const [a,b,expected] of [[null,0,'unmeasured then'],[0,null,'unmeasured now'],[null,null,'unmeasured now']] as const) {
    const snapshot = (n:number|null) => ({...rec,upkeep:{orphans:n,unresolvedDocClaims:n}});
    context.renderChanges(main,{...report,changes:compareAudits(snapshot(a),snapshot(b),[])},helpers);
    assert.match(main.innerHTML,new RegExp('Upkeep[\\s\\S]*'+expected,'i'));
  }
  context.renderChanges(main,{...report,changes:compareAudits(rec,rec,[])},helpers);
  assert.match(main.innerHTML,/Both audits had no upkeep/i);
});
test('Dead code navigation, unused export source jump and Evidence claims', async t => {
  const output = mkdtempSync(resolve(tmpdir(),'repo-lens-upkeep-ui-'));
  t.after(() => rmSync(output,{recursive:true,force:true}));
  const later = {...report.staticFindings[0],message:'later',locations:[{path:'app/routes.ts',line:12}]};
  render({...report,architecture:large(),staticFindings:[...report.staticFindings,later],tools:[{...report.tools[0],dropped:8}]},output);
  const cached = globSync(`${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-mac-*/chrome-headless-shell`).sort().at(-1);
  const browser = await chromium.launch({executablePath:process.env.REPO_LENS_BROWSER ?? cached});
  try { await checkUpkeep(await browser.newPage(),pathToFileURL(resolve(output,'index.html')).href); }
  finally { await browser.close(); }
});

import {architectureFixture} from './architecture-fixture.mts';
import * as architecture from '../scripts/bflog.mts';
const path = 'app/routes.ts';
const raw = architectureFixture(path,'lib/orphan.ts');
raw.purity.modules = Array.from({length:102},(_,i)=>({...raw.purity.modules[0],guess:Math.min(i,100)}));
function large() {
  const raw = architectureFixture(path,'lib/orphan.ts');
  const files = [path,'lib/orphan.ts',...Array.from({length:598},(_,i)=>'file'+i+'.ts')];
  raw.deps.knots[0].files = files;
  raw.deps.links = files.slice(1).flatMap(to=>[{...raw.deps.links[0],to},{...raw.deps.links[0],path:to,to:path}]);
  raw.purity.modules = Array.from({length:900},(_,i)=>({...raw.purity.modules[0],name:'Class'+i,
    functions:5+i,guess:Math.floor(i/9),worst:i===0?100:Math.floor(i/9)}));
  raw.paths.objects[0].things = Array.from({length:60},(_,i)=>({name:i?'member'+i:'a'.repeat(70),places:1}));
  const sizes = [120,...Array(10).fill(6),2,...Array(18).fill(1)];
  const unit = raw.cohesion.units[0];
  unit.methods = 200;
  unit.parts = sizes.map((length,i)=>Array.from({length},(_,j)=>({name:i===1 && !j?'b'.repeat(70):'method'+i+'_'+j,line:2})));
  return architecture.architectureReadings(files,key=>raw[key]);
}
for (const expected of ['120 of 200 belong together, 18 stand alone','Used by 599 files','Uses 599 files','1 reaches outside','Knot of 600 files']) {
  test('Architecture file '+expected,()=>{
    const html = context.fileArchitecture(large(),path,helpers);
    assert.ok(html.includes(expected),expected);
    assert.ok(html.includes('href="#architecture"'));
  });
}
test('Architecture stores only separate parts of two or more',()=>{
  assert.equal(large().cohesion.data?.[0].parts.length,11);
});
for (const expected of ['Changes the least','Changes the most','comes apart','52 more','Showing 10 of 450']) {
  test('Architecture grid '+expected,()=>{
    const main = {innerHTML:'',querySelectorAll:()=>[]};
    context.renderArchitecture(main,large(),helpers);
    assert.ok(main.innerHTML.includes(expected),expected);
    assert.ok(!main.innerHTML.includes('lib/orphan.ts:undefined'));
    assert.ok(!main.innerHTML.includes('Showing 1 of 1'));
  });
}
const facts = () => architecture.architectureReadings([path,'lib/orphan.ts','skip.rb'],key=>raw[key]);
test('Architecture uses plain file links for modules and skipped files',()=>{
  const main = {innerHTML:'',querySelectorAll:()=>[]};
  context.renderArchitecture(main,facts(),helpers);
  assert.match(main.innerHTML,/^<div class="stack">/,'Cards need the same gaps as on other pages');
  assert.ok(!main.innerHTML.includes(':undefined'));
});
for (const [key,expected] of Object.entries({deps:'99',purity:'save, line 1',paths:'order.owner',cohesion:'a&lt;"b7'})) {
  test('Architecture '+key,()=>{
    const data = facts();
    assert.doesNotMatch(JSON.stringify(data),/outside\.rb/);
    assert.equal(context.fileArchitecture(data,'skip.rb',helpers).includes('pure'),false);
    const main = {innerHTML:'',querySelectorAll:()=>[]};
    context.renderArchitecture(main,data,helpers);
    assert.ok(main.innerHTML.includes(expected),expected);
    assert.doesNotMatch(main.innerHTML,/data-check-sort="1"[^>]*>Functions</);
    assert.match(context.fileArchitecture(data,path,helpers),/Used by|Uses/);
    assert.doesNotMatch(main.innerHTML,/a<"b/);
  });
}
test('Old reports omit Architecture and missing measurements explain installation',()=>{
  assert.equal(context.fileArchitecture(undefined,path,helpers),'');
  const main = {innerHTML:'',querySelectorAll:()=>[]};
  context.renderArchitecture(main,{},helpers);
  assert.match(main.innerHTML,/install bflog/i);
});
test('Malformed method evidence leaves the other sections usable',()=>{
  const data = architecture.architectureReadings([path],key=>key==='cohesion'
    ? {...raw.cohesion,units:[{...raw.cohesion.units[0],parts:[null,[]]}]}:raw[key]);
  assert.equal(data.cohesion.status,'failed');
  assert.equal(data.purity.status,'measured');
});
test('A failed architecture command cannot imply partial coverage',()=>{
  const snapshot = {architecture:facts(),runs:[{id:'bflog-paths',status:'failed'},{id:'suite',status:'passed'}]};
  assert.equal(context.coverageFailures(snapshot),0);
});
