import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { render } from '../scripts/audit.mts';
import { createContext, runInContext } from 'node:vm';
import { storyReport, fix } from './story-fixture.mts';
import { observeFixes } from '../scripts/fixes-core.mts';

function views(onDocument: (name:string,handler:(event:Record<string,unknown>) => void) => void = () => {}) {
  const stop = new Error('Browser bootstrap');
  // The map view listens on the document and window for drags, Escape and resizes; these renders never fire them.
  const context = createContext({ document: { getElementById() { throw stop; }, addEventListener:onDocument }, setTimeout, window: { addEventListener() {} } });
  assert.throws(() => runInContext(readFileSync('assets/report.js', 'utf8'), context), error => error === stop);
  return context;
}
test('saved report and grouped measurements render separate check tables',()=>{
  const location = {path:'a.rb',line:1};
  const file = {...storyReport.files[0],path:'a.rb',functions:[{name:'work',line:1,endLine:1,complexity:7,tokens:10,nloc:1,parameters:0}]};
  const old:import('../scripts/model.mts').Report = {...storyReport,files:[file],clones:[{first:location,second:location,lines:5,tokens:55}],
    ruby:{flogVersion:'1',flayVersion:'1',unlocatedMethods:0,flog:[{name:'legacy',location,score:9}],flay:[{name:'old pair',mass:50,locations:[location,location]}]}};
  const context = views();
  const show = (report:typeof old,mode:string)=>{
    const spec = context.checkSpec({mode,helpers:{report,sourceFiles:report.files,escape:String,status:String,sourceButton:(path:string,v:{label?:string})=>v.label??path}});
    return spec.rows.map((r:{cells:string[]})=>r.cells.join(' ')).join(' ')+(spec.extra??'');
  };
  assert.match(show(old,'complexity'),/work.*7/);
  assert.match(show(old,'clones'),/a.rb.*55/);
  assert.match(show(old,'ruby'),/legacy.*Flay/s);
  const current = {...old,ruby:null,clones:[],duplicates:[{mass:90,identical:true,locations:Array(40).fill(location)}],
    files:[{...file,functions:[{...file.functions[0],bflog:{score:8,assignments:2,branches:3,calls:7}}]}]};
  assert.match(show(current,'clones'),/<details/);
  assert.match(show(current,'ruby'),/work.*8.*2.*3.*7/);
});
test('an unreviewed fix link identifies the missing review', () => {
  const report = { ...storyReport, review: null };
  const fixes = observeFixes({ version: 1, fixes: [fix('F', { kind: 'review' }, { findings: ['fp_000000000099'] })] }, report, { path: 'fixes.json' });
  const main = { innerHTML: '' };
  views().createStoryView({ main, report: { ...report, fixes }, mapView: {}, helpers: { escape: String, intro: String } }).fixes();
  assert.match(main.innerHTML, /fp_000000000099 \(review not run\)/);
  assert.match(main.innerHTML, /title="[^"]*since the ledger was last committed[^"]*taken as written/i);
});

test('the default overlay renders a node called constructor without a chip', () => {
  const work = { innerHTML: '', classList: { toggle() {} } }, main = { querySelector: () => work, addEventListener() {} };
  const atlas = { nodes: { constructor: { x: 0, y: 0, width: 80, height: 40 } }, routes: {}, tables: {} };
  views().createMapView({ main, map: storyReport.map, views: { architecture: { atlas } }, helpers: { escape: String } }).focus('architecture', null);
  assert.match(work.innerHTML, /data-map-select="node:constructor"/);
  assert.doesNotMatch(work.innerHTML, /class="chip"/);
});

test('a saved conforming count is rendered as text', () => {
  const rule = {id:'r',status:'proposed',example:{path:'a',line:1},detector:{kind:'judged'}};
  const result = {id:'r',state:'judged',conforming:'A & B',deviants:[],unscanned:[]};
  const html = views().conventionCard(rule,{conventions:{results:[result]}},{escape:(s:unknown) => String(s).replaceAll('&','&amp;'),sourceButton:String,configPath:'config',auditScript:'audit'});
  assert.match(html,/A &amp; B conforming/);
});

test('Understanding aligns the four numeric readings with their headers', () => {
  const html = views().understandingPage({report:storyReport,index:[{path:'app/routes.ts',role:'source',commits:7,cyclomatic:3,coverage:null}],pending:0,helpers:{escape:String,intro:String,fileLink:String}});
  assert.equal(html.split('<tbody>')[1].match(/<td class="numeric"/g)?.length,4);
});
test('command status identifies failures, all passing, skipped and empty runs', () => {
  const render = (statuses: string[]) => views().commandStatus({runs:statuses.map((status,id) => ({id:String(id),status}))},String);
  assert.match(render(['passed','failed','blocked']),/href="#evidence"[^>]*>partial<.*2 of 3 commands failed or blocked/);
  assert.match(render(['passed']),/title="[^"]*configured commands[^"]*Evidence[^"]*">commands passed</i);
  assert.match(render([]),/no commands run/);
  assert.match(render(['skipped']),/1 of 1 command skipped/);
});

test('report navigation groups links in reading order', t => {
  const output = mkdtempSync(join(tmpdir(),'lens-nav-'));
  t.after(() => rmSync(output,{force:true,recursive:true}));
  render({...storyReport,runs:[]},output);
  const nav = readFileSync(join(output,'index.html'),'utf8').match(/<nav aria-label="Audit sections">([\s\S]*?)<\/nav>/)![1];
  assert.deepEqual([...nav.matchAll(/<h\d[^>]*>([^<]+)<\/h\d>/g)].map(m=>m[1]),['Read','Understand','Quality','Consistency','Track']);
  assert.match(nav,/<div role="group" aria-labelledby="nav-track">[^]*?<a href="#fixes"><span>Fixes<\/span><\/a><a href="#evidence"><span>Run evidence<\/span><\/a><\/div>/);
  assert.deepEqual([...nav.matchAll(/<a href="#([^"]+)"/g)].map(m=>m[1]),['overview','tour','changes','map','understanding','files','coverage','samples','hotspots','principles','patterns','dead-code','conventions','dependencies','fixes','evidence']);
});

test('status reflects configured command IDs when built-in analyzers also ran', () => {
  const report = {...storyReport,commandIds:[],runs:[{...storyReport.runs[0],id:'eslint-metrics'}]};
  assert.match(views().commandStatus(report,String),/no commands run/);
  assert.match(views().commandStatus({...report,commandIds:['missing']},String),/did not run/);
});

test('Evidence identifies the selected gate threshold and diagnostic selector', () => {
  const gate = {newFindings:'medium',diagnostics:[{run:'static',rule:'example-rule'}]};
  const html = views().gateSection({...storyReport,gate},String);
  assert.match(html,/newFindings[^]*?medium[^]*?skipped/);
  assert.match(html,/diagnostics[^]*?static[^]*?example-rule[^]*?skipped/);
});

test('saved dependency counts render as text',() => {
  const count = '<b>fixture</b>', escape = (s:unknown) => String(s).replaceAll('<','&lt;');
  const dependencies = {direct:[{name:'pkg',imported:{source:count,test:count}}],transitive:count,undeclared:[{example:{},files:count}],aliases:[]};
  const html = views().dependenciesPage({...storyReport,dependencies},{intro:String,escape,sourceButton:String});
  assert.ok(!html.includes(count),'dependency count reached markup');
  assert.equal(html.split('&lt;b>fixture').length-1,4);
});

function mapPointer() {
  type Handler = (event:Record<string,unknown>) => void;
  const events = new Map<string,Handler>(),listen = (name:string,fn:Handler) => events.set(name,fn);
  let transform = 'none';
  const stage = {clientHeight:320,getBoundingClientRect:() => ({height:320}),classList:{add(){},remove(){}}};
  const canvas = {getBoundingClientRect:() => ({left:0,top:0}),style:{setProperty:(_key:string,value:string) => { transform=value; }}};
  const main = {addEventListener:listen,querySelector:(sel:string) => sel === '.map-stage' ? stage : canvas};
  views(listen).createMapView({main,map:storyReport.map,views:{},helpers:{}});
  return {fire:(name:string,fields:object) => events.get(name)!({target:{closest:() => stage},clientX:0,clientY:0,preventDefault(){},...fields}),transform:() => transform};
}
test('a pointer move without buttons ends a missed release',() => {
  const map = mapPointer();
  map.fire('pointerdown',{button:0});
  map.fire('pointermove',{buttons:1,clientX:6,clientY:10});
  const before = map.transform();
  map.fire('pointermove',{buttons:0,clientX:21,clientY:22});
  map.fire('pointermove',{buttons:1,clientX:40,clientY:30});
  assert.equal(map.transform(),before,'map continued dragging after release');
});
test('wheel lines and pages use their pixel equivalents',() => {
  const wheel = (deltaY:number,deltaMode:number) => {
    const map = mapPointer();
    map.fire('wheel',{deltaY,deltaMode});
    return map.transform();
  };
  assert.equal(wheel(3,1),wheel(48,0));
  assert.equal(wheel(1,2),wheel(320,0));
});
