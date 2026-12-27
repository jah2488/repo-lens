import test from 'node:test';
import assert from 'node:assert/strict';
import * as analyzer from '../scripts/bflog.mts';
import { storyReport } from './story-fixture.mts';
import { checkKinds } from '../scripts/check-kinds.mts';
import { summarizeHistory } from '../scripts/history-core.mts';
import { importCode } from '../scripts/collect.mts';
import { measurementPlan } from '../scripts/live.mts';
const config = {root:process.cwd(),output:'out',source:['*'],tests:[],commands:[],name:'fixture',scope:'all',sampleSeed:'x',churnDays:1,limitations:[],bflog:'custom'};
const files = ['a.py','skip.py','unknown.xyz','types.d.ts'].map(path=>({...storyReport.files[0],role:'source' as const,path,source:'x'}));
const data = {version:'v123',skipped:['skip.py'],functions:[],duplicates:[]};
test('discard external locations before validating retained spans',()=>{
  const loc = {path:'a.py',line:1,endLine:1};
  const read = (path:string)=>analyzer.codeReadings({...data,duplicates:[{mass:75,identical:true,locations:[loc,{path,line:999,endLine:999}]}]},files);
  assert.deepEqual(read('outside.py').data.duplicates,[]);
  assert.throws(()=>read('a.py'),/a.py/);
});
test('old receipts request a new audit and live metrics use a single code command',()=>{
  assert.match(importCode(config,[],files).limitations.join(' '),/new audit.*complexity/i);
  for(const signal of ['metrics','duplicates']) assert.deepEqual(measurementPlan(config,'a.py',signal).argv,['custom','--json','--mass','50','.']);
  assert.throws(()=>measurementPlan(config,'a.py','ruby'));
});
test('a skipped file leaves the measured file comparable and its clones check Met',()=>{
  const code = analyzer.codeReadings({...data,functions:[{...fn(1,4),path:'a.py'}]},files);
  const report = {...storyReport,tools:code.tools,duplicates:code.data.duplicates,files:files.map(file=>({...file,functions:code.data.readings.get(file.path)??null}))};
  const state = (path:string)=>checkKinds.clones.read({kind:'clones',path},report).state;
  assert.deepEqual(files.map(f=>state(f.path)),['met','unmeasured','unmeasured','unmeasured']);
  const point = summarizeHistory(report,config,{id:'x',sampledAt:'',committedAt:'',reportDirectory:'',reportHref:'',elapsedMs:0,policies:{}});
  assert.match(point.metrics.bflog.basis,/v123/);
  assert.equal(point.metrics.cyclomatic.state,'partial');
  assert.equal(point.files[0].metrics.cyclomatic.state,'measured');
});
const fn = (column:number,cyclomatic:number,endLine=1,line=1,cognitive=0)=>({path:'a.ts',name:'raw',column,line,endLine,cyclomatic,cognitive,tokens:20,codeLines:1,parameters:1,score:1,assignments:1,branches:0,calls:0});
test('physical lines and columns pair names and explanations',()=>{
  const result = analyzer.codeFunctions('a.ts','/*\u2028*/ const a=()=>1,b=()=>2',[fn(23,5),fn(15,3)]);
  assert.deepEqual(result.functions.map(f=>[f.name,f.complexity,!!f.flog]),[['a',3,true],['b',5,true]]);
});
test('span mismatch discards all explanations only',()=>{
  const result = analyzer.codeFunctions('a.ts','const a=()=>1,b=()=>2',[fn(1,5),fn(15,3,2)]);
  assert.ok(result.mismatch);
  assert.deepEqual(result.functions.map(f=>[f.complexity,f.flog]),[[5,undefined],[3,undefined]]);
  const code = analyzer.codeReadings({...data,functions:[fn(1,5)]},[{...files[0],path:'a.ts',source:'const a=()=>1,b=()=>2'}]);
  assert.match(code.limitations.join(' '),/a\.ts.*Flog TS/);
  assert.equal(code.data.readings.get('a.ts')?.[0].complexity,5);
});


test('parser-backed complexity keeps adjacent TypeScript function boundaries separate', () => {
  const source = 'function getPath(value: Record<string, unknown>, path: string): unknown {\n let current: unknown = value;\n for (const part of path.split(".")) {\n if (!current) return null;\n current = (current as Record<string, unknown>)[part];\n }\n return current;\n}\nfunction compare(a: number) { if (a > 2) return true; return false; }';
  const result = analyzer.codeFunctions('a.mts',source,[fn(1,3,8,1,3),fn(1,2,9,9)]).functions;
  const path = result.find(f => f.name.includes('getPath'))!;
  assert.equal(path.line, 1);
  assert.equal(path.endLine, 8);
  assert.equal(path.complexity, 3);
  assert.equal(path.cognitive, 3);
  assert.equal(result.find(f => f.name.includes('compare'))!.complexity, 2);
});

test('TSX functions retain their own complexity and source span', () => {
  const result = analyzer.codeFunctions('a.tsx', 'export const View = ({ok}: {ok:boolean}) => <div>{ok ? <span>yes</span> : null}</div>;',[fn(1,2)]).functions;
  assert.equal(result[0].complexity, 2);
});

test('default-parameter callback complexity belongs to the callback', () => {
  const result = analyzer.codeFunctions('a.ts', 'function outer(callback = (x: boolean) => x ? 1 : 0) { return callback(true); }',[fn(1,1),fn(27,2,1,1,1)]).functions;
  assert.equal(result.find(f => f.name === 'outer')!.cognitive, 0);
});

import * as live from '../scripts/live.mts';
test('live non-JS scores retain their unit',()=>{
  const {functions} = analyzer.codeFunctions('a.py','x',[fn(1,4)]);
  assert.match(live.functionSummary(functions),/Peak bflog 1.0/);
});
