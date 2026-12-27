import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { Script } from 'node:vm';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { collectAudit, inventory, snapshot, writeJson } from '../scripts/collect.mts';
import * as skeleton from '../scripts/map-core.mts';
import { checkLedger, observeFixes } from '../scripts/fixes-core.mts';
import { buildTour } from '../scripts/tour-core.mts';
import { compareAudits } from '../scripts/delta-core.mts';
import { detectorFor } from '../scripts/conventions-core.mts';
import { fix, storyTour } from './story-fixture.mts';
import type { AuditConfig, Convention, ConventionFile, Detector } from '../scripts/model.mts';

const loc = (path: string, line: number) => ({path,line});
const example = loc('lib/good.ts',1);
const rule = (detector: Detector, extra: Partial<Convention> = {}): Convention => ({ id:'http', concern:'HTTP', statement:'Use the project client.', example, status:'proposed', detector, ...extra });
const confirmed = { status:'confirmed', confirmedBy:'Engineer', confirmedAt:'2026-12-02T12:00:00Z' } as const;
const ban = {kind:'import-ban',files:['**/*'],specifier:'axios'} as const;
const one = {kind:'one-of',canonical:'client',alternatives:['axios']} as const;
const missed = ['app/broken.ts','app/raw.py'];
const contents = {
  'lib/good.ts': "import 'client';",
  'app/bad.ts': "import 'axios';\nimport 'axios';\nimport '../lib/good.js';\nexport { type X } from 'axios';",
  'app/quiet.ts': "import type { A } from 'axios';",
  'app/raw.py': 'pass',
  'app/test.ts': "import '@scope/pkg/sub/item';",
  'app/broken.ts': "import { from 'axios';",
  'app/support.ts': "import 'axios';",
};
function fixture(t: TestContext) {
  const root = mkdtempSync(resolve(tmpdir(),'repo-lens-conventions-'));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const git = (...args: string[]) => execFileSync('git',['-C',root,'-c','user.name=Test','-c','user.email=test@example.test',...args]);
  git('init','-q');
  for (const dir of ['app','lib','state','out']) mkdirSync(resolve(root,dir));
  for (const [path,source] of Object.entries(contents)) writeFileSync(resolve(root,path),source);
  const config: AuditConfig = {root,output:resolve(root,'out'),state:'state',map:'map.json',source:['app/bad.ts','app/quiet.ts','lib/**','**/*.py','app/broken.ts'],tests:['app/test.ts'],support:['app/support.ts'],name:'fixture',scope:'fixture',limitations:[],commands:[],sampleSeed:'fixture',churnDays:1};
  const identity = snapshot(config,inventory(config));
  writeJson(resolve(config.output,'snapshot.json'),identity);
  writeJson(resolve(config.output,'runs.json'),[]);
  writeJson(resolve(root,'config.json'),config);
  const path = resolve(root,'state/conventions.json');
  const put = (rules: readonly Convention[]) => writeJson(path,{version:1,rules});
  const collect = () => collectAudit(config);
  const evaluate = (d: Detector) => { put([rule(d)]); return collect().report.conventions!.results[0]; };
  const map = () => writeJson(resolve(root,'map.json'),{sourceDigest:identity.sourceDigest,title:'Test',limitations:[],lanes:['app','lib','empty'].map(id => ({id,label:id})),nodes:['app','lib'].map(id => ({id,label:id,kind:'module',lane:id,files:Object.keys(contents).filter(path => path.startsWith(id + '/')).map(path => ({path}))})),edges:[]});
  const confirm = (id: string, by = 'An Engineer') => execFileSync(process.execPath,['scripts/audit.mts','confirm',resolve(root,'config.json'),id,'--by',by],{stdio:'pipe'});
  const read = (): ConventionFile => JSON.parse(readFileSync(path,'utf8'));
  return {config,identity,git,put,collect,evaluate,map,confirm,read,path};
}

test('static imports retain repeated lines, raw packages and resolved inventory paths', t => {
  const imports = skeleton.staticImports(inventory(fixture(t).config));
  assert.deepEqual(imports.get('app/bad.ts'),[{specifier:'axios',line:1,local:false,resolved:null},{specifier:'axios',line:2,local:false,resolved:null},{specifier:'../lib/good.js',line:3,local:true,resolved:'lib/good.ts'}]);
  assert.equal(imports.get('app/broken.ts'),null);
  assert.deepEqual(imports.get('app/quiet.ts'),[]);
});
test('import ban cites every banned line in readable source and tests', t => {
  const f = fixture(t), r = f.evaluate(ban);
  assert.deepEqual([r.state,r.conforming,r.deviants,r.unscanned],['measured',3,[loc('app/bad.ts',1),loc('app/bad.ts',2)],missed]);
  for (const [specifier,where] of [['lib/**',loc('app/bad.ts',3)],['@scope/pkg/*',loc('app/test.ts',1)]] as const)
    assert.deepEqual(f.evaluate({...ban,specifier}).deviants,[where]);
});
test('one-of ignores unrelated files and excludes mixed files from conformers', t => {
  const f = fixture(t), r = f.evaluate(one);
  assert.deepEqual([r.conforming,r.deviants,r.unscanned],[1,[loc('app/bad.ts',1),loc('app/bad.ts',2)],missed]);
  assert.equal(f.evaluate({...one,canonical:'lib/**'}).conforming,0);
  assert.deepEqual(f.evaluate({...one,alternatives:['@scope/pkg/*']}).deviants,[]);
  assert.deepEqual(f.evaluate({...one,files:['app/test.ts'],alternatives:['@scope/pkg/*']}).deviants,[loc('app/test.ts',1)]);
});
test('layer needs a map and both lanes and counts owned imports', t => {
  const f = fixture(t), d = {kind:'layer',from:'app',to:'lib'} as const;
  const absent = f.evaluate(d);
  assert.deepEqual([absent.state,absent.conforming,absent.deviants],['unmeasured',null,null]);
  assert.match(absent.note,/map/i);
  f.map();
  const r = f.evaluate(d);
  assert.deepEqual([r.conforming,r.deviants,r.unscanned],[2,[loc('app/bad.ts',3)],missed]);
  for (const key of ['from','to']) assert.throws(() => f.evaluate({...d,[key]:'typo'}),/lane.*typo/i);
  assert.equal(f.evaluate({...d,from:'empty'}).state,'unmeasured');
});
test('naming uses basenames and pattern cites individual lines', t => {
  const f = fixture(t);
  const n = f.evaluate({kind:'naming',files:['app/test.ts','app/raw.py','app/support.ts'],pattern:'^test'});
  assert.deepEqual([n.conforming,n.deviants],[1,[loc('app/raw.py',1)]]);
  const p = f.evaluate({kind:'pattern',files:['app/bad.ts','app/raw.py'],forbid:"^import 'axios'"});
  assert.deepEqual([p.conforming,p.deviants],[1,[loc('app/bad.ts',1),loc('app/bad.ts',2)]]);
});
test('file detectors exclude matching paths before measuring or reporting scan gaps', t => {
  const f = fixture(t), except = ['app/b*.ts','**/*.py'];
  for (const d of [ban,one,{kind:'naming',files:['**/*'],pattern:'^(good|test|quiet)'},{kind:'pattern',files:['**/*'],forbid:"^import 'axios'"}] as const) {
    const detector = {...d,except}, result = f.evaluate(detector);
    assert.deepEqual(result.deviants,[],d.kind + ' counted an excluded file');
    assert.deepEqual(result.unscanned,[]);
    assert.equal(result.conforming,d.kind === 'one-of' ? 1 : 3);
    for (const glob of except) assert.ok(detectorFor(detector).describe(detector).includes(glob));
    assert.equal(f.evaluate({...d,except:['**/*']}).state,'unmeasured');
    for (const invalid of [[],[' '],42]) assert.throws(() => f.evaluate({...d,except:invalid} as Detector),/glob/);
  }
});

test('import detectors omit declaration files from both counts and scan gaps',t => {
  const f = fixture(t);
  writeFileSync(resolve(f.config.root,'lib/globals.d.ts'),"import 'axios';");
  writeJson(resolve(f.config.output,'snapshot.json'),snapshot(f.config,inventory(f.config)));
  const reading = f.evaluate({...ban,files:['**/*.d.ts']});
  assert.equal(reading.state,'unmeasured');
  assert.deepEqual(reading.unscanned,[]);
});
test('empty scopes and wholly unreadable scopes have no counts', t => {
  const f = fixture(t);
  for (const d of [ban,one,{kind:'naming',pattern:'.'},{kind:'pattern',forbid:'.'}] as const) {
    const r = f.evaluate({...d,files:['missing/**']});
    assert.deepEqual([r.state,r.conforming,r.deviants,r.unscanned],['unmeasured',null,null,[]]);
    assert.ok(r.note);
  }
  for (const d of [ban,one]) {
    const r = f.evaluate({...d,files:['**/*.py']});
    assert.deepEqual([r.state,r.conforming,r.deviants,r.unscanned],['unmeasured',null,null,['app/raw.py']]);
  }
});
test('judged verdicts expire and current citations must resolve', t => {
  const f = fixture(t), verdict = {sourceDigest:f.identity.sourceDigest,conforming:4,note:'Reviewed four callers.',deviants:[example]};
  const current = f.evaluate({kind:'judged',verdict});
  assert.deepEqual([current.state,current.conforming,current.deviants,current.note],['judged',4,[example],verdict.note]);
  for (const d of [{kind:'judged'},{kind:'judged',verdict:{...verdict,sourceDigest:'old',deviants:[loc('gone',99)]}}] as const) {
    const stale = f.evaluate(d);
    assert.deepEqual([stale.state,stale.conforming,stale.deviants],['unmeasured',null,null]);
    assert.match(stale.note,/needs re-review on this snapshot/i);
  }
  for (const patch of [{deviants:[loc('gone',1)]},{deviants:[loc('app/support.ts',1)]},{conforming:-1},{conforming:0.5},{note:' '},{deviants:null}])
    assert.throws(() => f.evaluate({kind:'judged',verdict:{...verdict,...patch}} as Detector),/verdict|cite/i);
});

test('collector rejects invalid rule fields and detectors', t => {
  const f = fixture(t);
  for (const patch of [{id:'bad id'},{concern:' '},{statement:''},{example:loc('gone',1)},{example:{...example,endLine:12}},{status:'maybe'},{retired:''},{status:'confirmed'},{...confirmed,confirmedBy:' '},{...confirmed,confirmedAt:'12/2/2026'}]) {
    f.put([{...rule(ban),...patch} as Convention]); assert.throws(f.collect);
  }
  f.put([rule(ban),rule(ban)]); assert.throws(f.collect,/duplicate/i);
  for (const d of [{kind:'constructor'},{kind:['judged']},{...ban,files:[]},{...ban,files:[3]},{...ban,specifier:''},{kind:'layer',from:'',to:'app'},{...one,alternatives:[]},{...one,canonical:''},{...one,alternatives:[' ']},{...one,files:42},
    ...['[','a'.repeat(201)].flatMap(regex => [{kind:'pattern',files:['*'],forbid:regex},{kind:'naming',files:['*'],pattern:regex}])]) {
    f.put([rule(d as Detector)]); assert.throws(f.collect,/http/);
  }
  writeJson(f.path,{version:2,rules:[]}); assert.throws(f.collect,/version/i);
});
test('HEAD protects commitments and allows retirement, new judgments and proposal edits', t => {
  const f = fixture(t), stable = rule(ban,confirmed), proposal = rule(ban,{id:'draft'}), judged = rule({kind:'judged'},{id:'read',...confirmed});
  f.put([stable,proposal,judged]); f.git('add','state'); f.git('commit','-qm','authored rules');
  for (const replacement of [[],[{...stable,statement:'Changed'}],[{...stable,concern:'Changed'}],[{...stable,detector:{...ban,specifier:'other'}}],[{...stable,detector:{...ban,except:['lib/**']}}],[{...stable,status:'proposed' as const}]]) {
    f.put([...replacement,judged]); assert.throws(f.collect,/http/);
  }
  f.put([{...stable,retired:'Replaced by v2'},rule(ban,{id:'v2'}),{...proposal,statement:'Changed'},{...judged,detector:{kind:'judged',verdict:{sourceDigest:f.identity.sourceDigest,note:'Read',conforming:1,deviants:[]}}}]);
  const before = readFileSync(f.path), {report,audits} = f.collect();
  assert.equal(report.conventions!.committed,true);
  assert.equal(report.conventions!.rules.length,4);
  assert.deepEqual(report.conventions!.results.map(r => r.id),['v2','draft','read']);
  assert.deepEqual(audits!.record.conventions,[{id:'read',deviants:0,unscanned:0}]);
  assert.deepEqual(readFileSync(f.path),before);
});
test('confirmation changes one live proposal and refuses unavailable ids', t => {
  const f = fixture(t), other = rule(ban,{id:'other',retired:'Superseded'});
  f.put([rule(ban),other]); f.confirm('http');
  const [picked,untouched] = f.read().rules;
  assert.deepEqual(untouched,other);
  assert.deepEqual(picked,{...rule(ban),...confirmed,confirmedBy:'An Engineer',confirmedAt:picked.confirmedAt});
  assert.equal(new Date(picked.confirmedAt!).toISOString(),picked.confirmedAt);
  const {report,audits} = f.collect();
  assert.equal(report.conventions!.rules[0].confirmedBy,'An Engineer');
  assert.deepEqual(audits!.record.conventions,[{id:'http',deviants:2,unscanned:2}]);
  const before = readFileSync(f.path);
  for (const [id,error] of [['http',/already confirmed/i],['other',/retired/i],['missing',/unknown/i]] as const) assert.throws(() => f.confirm(id),error);
  assert.deepEqual(readFileSync(f.path),before);
});
test('audit records distinguish missing, proposed, measured and unmeasured rules', t => {
  const f = fixture(t);
  assert.equal(f.collect().report.conventions,null);
  assert.equal(f.collect().audits!.record.conventions,null);
  f.put([rule(ban,confirmed),rule({kind:'judged'},{...confirmed,id:'read'}),rule(ban,{id:'draft'})]);
  assert.deepEqual(f.collect().audits!.record.conventions,[{id:'http',deviants:2,unscanned:2},{id:'read',deviants:null,unscanned:0}]);
});
test('ledger reads confirmed rules and rejects unavailable commitments', t => {
  const f = fixture(t);
  const judged = rule({kind:'judged',verdict:{sourceDigest:f.identity.sourceDigest,conforming:1,deviants:[example],note:'Reviewed'}},{...confirmed,id:'reviewed'});
  f.put([rule(ban,confirmed),judged,rule({kind:'judged'},{...confirmed,id:'unread'}),rule(ban,{id:'draft'}),rule(ban,{...confirmed,id:'old',retired:'Done'})]);
  const {report} = f.collect();
  const ledger = (rule:string,atMost:number) => ({version:1 as const,fixes:[fix('F',{kind:'convention',rule,atMost})]});
  for (const [id,atMost,state] of [['http',2,'unmeasured'],['http',1,'open'],['reviewed',1,'met'],['reviewed',0,'open'],['unread',0,'unmeasured']] as const) {
    const l = ledger(id,atMost); checkLedger(l,report);
    const reading = observeFixes(l,report,{ path: 'fixes.json' }).fixes[0].history[0];
    assert.equal(reading.state,state);
    if (id === 'http') assert.match(reading.value,/2 deviants.*2 files not scanned/);
  }
  for (const id of ['draft','old','missing']) assert.throws(() => checkLedger(ledger(id,0),report),new RegExp(id));
  assert.throws(() => checkLedger(ledger('http',-1),report),/atMost/);
});
test('tour anchors resolve a convention by id', t => {
  const f = fixture(t); f.put([rule(ban)]);
  const {report} = f.collect();
  const tour = (id:string) => ({...storyTour,sourceDigest:report.sourceDigest,chapters:[{id:'policy',title:'Policy',steps:[{id:'client',title:'Client',body:'Read the rule.',anchor:{kind:'convention' as const,id}}]}]});
  assert.equal(buildTour(tour('http'),report).tour.chapters[0].steps[0].id,'client');
  assert.throws(() => buildTour(tour('missing'),report),/unknown convention missing/i);
});
test('Changes preserves missing sides and per-rule unmeasured readings', () => {
  const record = {sourceDigest:'d',commit:'c',generatedAt:'now',findings:null};
  const before = {...record,conventions:[{id:'a',deviants:3},{id:'b',deviants:null},{id:'c',deviants:0},{id:'old',deviants:4}]};
  const after = {...record,conventions:[{id:'a',deviants:2},{id:'b',deviants:0},{id:'c',deviants:null},{id:'new',deviants:null}]};
  assert.deepEqual(compareAudits(before,after,[]).conventions,{nowOnly:['new'],thenOnly:['old'],shared:[{id:'a',then:3,now:2},{id:'b',then:null,now:0},{id:'c',then:0,now:null}].map(r => ({...r,thenUnscanned:undefined,nowUnscanned:undefined}))});
  for (const [a,b,side] of [[record,after,'previous'],[before,{...record,conventions:null},'current'],[record,record,'both']] as const) {
    const changes = compareAudits(a,b,[]); assert.equal(changes.conventions,null); assert.equal(changes.missing.conventions,side);
  }
});

test('relative imports resolve exact asset paths and parent directory indexes', () => {
  const file = (path:string,source = '') => ({path,source,sha256:'hash',role:'source' as const,functions:[],mutation: null, coverage:null,churn:null});
  const files = [file('app/use.ts',"import '../styles/theme.css';\nimport '..';"),file('styles/theme.css'),file('index.ts')];
  const imports = skeleton.staticImports(files);
  assert.deepEqual(imports.get('app/use.ts')?.map(s => s.resolved),['styles/theme.css','index.ts']);
  assert.deepEqual(skeleton.importEdges(files,imports),[{from:'app/use.ts',to:'index.ts',line:2}]);
});

test('Ruby package and relative imports with the same spelling have distinct targets', t => {
  const f = fixture(t);
  writeFileSync(resolve(f.config.root,'app/use.rb'),"require_relative 'axios'\nrequire 'rack'\nrequire 'axios'\n");
  writeFileSync(resolve(f.config.root,'app/axios.rb'),'');
  const config = {...f.config,source:[...f.config.source,'**/*.rb']};
  writeJson(resolve(config.output,'snapshot.json'),snapshot(config,inventory(config)));
  for (const [specifier,line] of [['axios',3],['rack',2],['app/axios.rb',1]] as const) {
    f.put([rule({...ban,files:['**/*.rb'],specifier})]);
    assert.deepEqual(collectAudit(config).report.conventions!.results[0].deviants,[loc('app/use.rb',line)]);
  }
});
test('judged rules are unmeasured when only support files exist', t => {
  const f = fixture(t), config = {...f.config,source:[],tests:[]};
  const id = snapshot(config,inventory(config)); writeJson(resolve(config.output,'snapshot.json'),id);
  f.put([rule({kind:'judged',verdict:{sourceDigest:id.sourceDigest,conforming:1,deviants:[],note:'Read'}},{example:loc('app/support.ts',1)})]);
  assert.equal(collectAudit(config).report.conventions!.results[0].state,'unmeasured');
});
test('a confirmed timestamp must be a real calendar date', t => {
  const f = fixture(t);
  f.put([rule(ban,{...confirmed,confirmedAt:'2026-02-31T00:00:00Z'})]);
  assert.throws(f.collect,/confirmedAt/);
});

test('an audit log rejects malformed or duplicate convention measurements even without a review', t => {
  const f = fixture(t), row = {id:'http',deviants:1};
  for (const conventions of [{},[null],[{...row,id:1}],[{...row,deviants:'3'}],[{...row,deviants:-1}],[{...row,deviants:0.5}],[{...row,unscanned:-1}],[row,row]]) {
    writeJson(resolve(f.config.root,'state/audits.json'),{version:1,audits:[{sourceDigest:'old',generatedAt:'then',commit:'abc',findings:null,conventions}]});
    assert.throws(f.collect,/convention/i);
  }
});

test('Ruby literal imports keep their sites with semicolons and inline guards', () => {
  const file = (path:string,source:string) => ({path,source,role:'source' as const,sha256:'hash',mutation: null, coverage:null,functions:[],churn:null});
  const files = [file('app/use.rb',"require_relative 'db';\nrequire_relative 'db' if ready?"),file('app/db.rb','')];
  assert.deepEqual(skeleton.staticImports(files).get('app/use.rb')?.map(s => [s.line,s.resolved]),[[1,'app/db.rb'],[2,'app/db.rb']]);
});

test('removing the whole conventions file respects confirmed rules at HEAD', t => {
  const f = fixture(t);
  const commitRules = (rules: readonly Convention[]) => { f.put(rules); f.git('add','state'); f.git('commit','-qm','record rules'); rmSync(f.path); };
  commitRules([rule(ban)]);
  assert.equal(f.collect().report.conventions,null);
  commitRules([rule(ban,confirmed)]);
  assert.throws(f.collect,/http.*removed/i);
});

test('withdrawn commitments can outlive their rule, file or run', t => {
  const f = fixture(t); f.map();
  f.put([rule({kind:'layer',from:'former',to:'app'},{...confirmed,retired:'Lane merged',example:loc('former.ts',1)})]);
  const {report} = f.collect();
  assert.deepEqual(report.conventions!.results,[]);
  for (const check of [{kind:'convention',rule:'http',atMost:1},{kind:'convention',rule:'gone',atMost:1},{kind:'command',run:'gone'},{kind:'coverage',path:'gone',atLeast:90}] as const) {
    const live = fix('F',check), withdrawn = {...live,withdrawn:'Replaced'};
    const ledger = {version:1 as const,fixes:[withdrawn]};
    checkLedger(ledger,report,{...ledger,fixes:[live]});
    assert.deepEqual(observeFixes(ledger,report,{ path: 'fixes.json' }).fixes[0].history,[]);
    if (check.kind === 'convention') assert.throws(() => checkLedger({...ledger,fixes:[live]},report),/withdraw/i);
  }
  f.put([rule({kind:'layer',from:'',to:'app'},{retired:'Lane merged'})]);
  assert.throws(f.collect,/lane ids/);
});
test('one-of rejects overlapping package specifications', t => {
  const f = fixture(t);
  for (const [canonical,alternative] of [['pkg/client','pkg/client'],['pkg/client','pkg/*'],['pkg/*','pkg/client'],['pkg/*','pkg/sub/*']])
    assert.throws(() => f.evaluate({...one,canonical,alternatives:[alternative]}),/overlap/);
  assert.doesNotThrow(() => f.evaluate({...one,canonical:'pkg/*',alternatives:['pkg-other/sub']}));
});
test('explicit import suffixes select their TypeScript siblings in order', () => {
  const file = (path:string,source='') => ({path,source,sha256:'hash',role:'source' as const,functions:[],mutation: null, coverage:null,churn:null});
  for (const [ext,extensions] of Object.entries({mjs:['mts','mjs'],cjs:['cts','cjs'],js:['ts','tsx','js','jsx'],jsx:['tsx','jsx']})) {
    const use = file('use.ts',`export * from "./client.${ext}";`);
    for (let i=0;i<=extensions.length;i++) {
      const present = ['ts','mts','tsx','js','jsx','cts','mjs','cjs'].filter(e => !extensions.slice(0,i).includes(e));
      assert.equal(skeleton.staticImports([use,...present.map(e => file('client.'+e))]).get('use.ts')![0].resolved,
        extensions[i] ? 'client.'+extensions[i] : null,ext+' with '+present.join(','));
    }
  }
});

test('a timed out pattern or naming scan is unmeasured and not tried again', t => {
  const f = fixture(t);
  // Exercise the real VM deadline with bounded, deterministic work.
  const run = Script.prototype.runInContext;
  let scans = 0;
  const delay = new Script(`const test = RegExp.prototype.test;
    RegExp.prototype.test = function(line) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,2000);
      return test.call(this,line);
    }`);
  t.mock.method(Script.prototype,'runInContext',function(this:Script,context: Parameters<typeof run>[0],options: Parameters<typeof run>[1]) {
    scans++;
    run.call(delay,context);
    return run.call(this,context,options);
  });
  for (const detector of [{kind:'pattern',files:['**/*'],forbid:'ordinary'},{kind:'naming',files:['**/*'],pattern:'ordinary'}] as const) {
    scans = 0;
    const result = f.evaluate(detector);
    assert.equal(result.state,'unmeasured');
    assert.equal(result.note,'the pattern did not finish within one second');
    assert.equal(scans,1);
  }
});
