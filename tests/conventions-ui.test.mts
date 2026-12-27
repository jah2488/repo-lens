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
import type { Convention, Report } from '../scripts/model.mts';
import { storyReport, storyTour } from './story-fixture.mts';
import { checkConventions } from './conventions-browser-check.mjs';

const hostile = '<img src=x>';
const example = {path:'app/routes.ts',line:2};
const rule: Convention = {id:'client',concern:hostile,statement:hostile,example,status:'confirmed',confirmedBy:hostile,confirmedAt:'2026-12-02T00:00:00Z',detector:{kind:'judged'}};
const step = {id:'policy',title:'Client',body:'Review this rule.',anchor:{kind:'convention' as const,id:'client'}};
const report: Report = {...storyReport,runs:[],tour:{tour:{...storyTour,chapters:[{id:'policy',title:'Policy',steps:[step]}]},omitted:[]},
  conventions:{path:'state/conventions.json',committed:false,rules:[rule,{...rule,id:'draft',status:'proposed',detector:{kind:'pattern',files:['*.ts'],forbid:hostile}}],
    results:[{id:'client',state:'judged',conforming:3,deviants:Array(51).fill(example),unscanned:[],note:hostile},{id:'draft',state:'unmeasured',conforming:null,deviants:null,unscanned:['unread'+hostile],note:'Needs re-review.'}]}};
const main = {innerHTML:''};
const context = createContext({document:{getElementById(){ throw Error('bootstrap'); }}});
assert.throws(() => runInContext(readFileSync('assets/report.js','utf8'),context),/bootstrap/);
const helpers = {escape:(s:unknown) => String(s).replaceAll('<','&lt;'),intro:(...s:string[]) => s.join(' '),empty:String,sourceButton:(path:string,{line}:{line?:number} = {}) => '<button>'+path+':'+line+'</button>',configPath:'/run/config.json',auditScript:'/tool kit/scripts/audit.mts'};
test('cards expose proposals, snapshot judgments, cited counts and scan gaps', () => {
  context.renderConventions(main,report,helpers);
  for (const s of ['Confirmed','Proposed','taken as written','3 conforming','51 deviants','50','agent','snapshot','awaiting an engineer','node \'/tool kit/scripts/audit.mts\' confirm \'/run/config.json\' draft --by "NAME"','unread&lt;img','Needs re-review.','&lt;img']) assert.ok(main.innerHTML.includes(s),s);
  assert.doesNotMatch(main.innerHTML,/<img/);
  const [picked,proposed] = main.innerHTML.split('<h2>Proposed');
  assert.equal((picked.match(/<button>/g) ?? []).length,51);
  assert.doesNotMatch(proposed,/\d+ (?:conforming|deviants)/);
  context.createStoryView({main,report,mapView:{},helpers}).tour('policy');
  assert.ok(picked.includes(main.innerHTML.match(/<article[\s\S]*?<\/article>/)![0]));
  context.renderConventions(main,{...report,conventions:null},helpers);
  assert.match(main.innerHTML,/agent proposes.*engineer confirms/i);
});
test('Changes labels unmeasured counts and identifies missing convention snapshots', () => {
  const record = {commit:'c',generatedAt:'today',sourceDigest:'d',findings:null};
  const snapshot = (v:number|null) => ({...record,conventions:[{id:'rule',deviants:v}]});
  const show = (changes:ReturnType<typeof compareAudits>) => {context.renderChanges(main,{...report,changes},helpers); return main.innerHTML;};
  assert.match(show(compareAudits(snapshot(null),snapshot(null),[])),/unmeasured then.*unmeasured now/);
  for (const [a,b,who] of [[record,snapshot(0),'previous audit'],[snapshot(0),record,'current audit'],[record,record,'both audits']] as const)
    assert.match(show(compareAudits(a,b,[])),new RegExp(who+' had no convention','i'));
});
test('Conventions navigation, Tour card and canonical source jump', async t => {
  const output = mkdtempSync(resolve(tmpdir(),'repo-lens-conventions-ui-'));
  t.after(() => rmSync(output,{recursive:true,force:true}));
  render(report,output);
  const cached = globSync(`${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-mac-*/chrome-headless-shell`).sort().at(-1);
  const browser = await chromium.launch({executablePath:process.env.REPO_LENS_BROWSER ?? cached});
  try { await checkConventions(await browser.newPage({viewport:{width:390,height:844}}),pathToFileURL(resolve(output,'index.html')).href); }
  finally { await browser.close(); }
});

test('Changes never renders a nonnumeric historical count as markup', () => {
  const record = {commit:'c',generatedAt:'then',sourceDigest:'d',findings:null,conventions:[{id:'client',deviants:1}]};
  const changes = compareAudits(record,record,[]);
  const malformed = {...changes,conventions:{...changes.conventions,shared:[{id:'client',then:hostile,now:1}]}};
  context.renderChanges(main,{...report,changes:malformed},helpers);
  assert.match(main.innerHTML,/unmeasured then/);
  assert.doesNotMatch(main.innerHTML,/<img/);
});

test('a measured card shows its confirmed-rule trend from the comparison audit', () => {
  const record = {commit:'c',generatedAt:'then',sourceDigest:'d',findings:null,conventions:[{id:'client',deviants:52}]};
  const changes = compareAudits(record,{...record,conventions:[{id:'client',deviants:51}]},[]);
  context.renderConventions(main,{...report,changes},helpers);
  assert.match(main.innerHTML,/52 deviants then.*51 deviants now/);
});

test('cards and Changes show unscanned counts beside deviant counts', () => {
  const conventions = {...report.conventions!,results:report.conventions!.results.map(r => ({...r,unscanned:['a','b']}))};
  const audit = {commit:'c',generatedAt:'today',sourceDigest:'d',findings:null,conventions:[{id:'client',deviants:51,unscanned:2}]};
  const changes = compareAudits(audit,audit,[]);
  context.renderConventions(main,{...report,conventions,changes},helpers);
  assert.match(main.innerHTML,/51 deviants · 2 files not scanned/);
  assert.match(main.innerHTML,/Unmeasured.*2 files not scanned/);
  context.renderChanges(main,{...report,changes},helpers);
  assert.match(main.innerHTML,/51 deviants.*2 files not scanned then.*51 deviants.*2 files not scanned now/);
});
test('retired rules of either status appear below Proposed with their reason', () => {
  const conventions = {...report.conventions!,rules:report.conventions!.rules.map(r => ({...r,retired:'Superseded'}))};
  context.renderConventions(main,{...report,conventions},helpers);
  const [active,retired] = main.innerHTML.split('<h2>Retired</h2>');
  assert.ok(retired,'missing Retired group');
  assert.doesNotMatch(active,/Superseded/);
  assert.equal(retired.match(/Superseded/g)?.length,2);
  assert.doesNotMatch(retired,/conforming|Needs re-review|Not scanned/);
});
test('convention membership describes the two measurements', () => {
  const audit = {commit:'c',generatedAt:'today',sourceDigest:'d',findings:null};
  const withRule = (id:string) => ({...audit,conventions:[{id,deviants:1}]});
  const changes = compareAudits(withRule('prior'),withRule('current'),[]);
  context.renderChanges(main,{...report,changes},helpers);
  assert.match(main.innerHTML,/measured then, not measured now<\/h3><ul><li>prior/i);
  assert.match(main.innerHTML,/measured now, not measured then<\/h3><ul><li>current/i);
});
