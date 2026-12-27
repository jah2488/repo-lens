import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { git } from '../scripts/run.mts';
import { kindFor } from '../scripts/check-kinds.mts';
import { storyReport } from './story-fixture.mts';
import { compareAudits } from '../scripts/delta-core.mts';
import { runAudit } from '../scripts/audit.mts';
import { digest } from '../scripts/core.mts';
import { auditRecord,loadAudits } from '../scripts/audits.mts';
import { buildFileIndex } from '../scripts/insights.mts';
const file = {...storyReport.files[0],role:'source' as const,source:'a\nb\nc\nd',sha256:'hash'};
const receipt = {path:file.path,sha256:'hash',start:1,end:2,outcome:'findings' as const,rules:'auth',reader:'Reader',recordedAt:'2026-01-01T10:00:00Z',mergedAt:'2026-01-02T10:00:00Z'};
test('reads cover distinct lines and only a single current whole-file receipt meets the ledger check',async () => {
  const { measureReads } = await import('../scripts/reads-core.mts');
  const later = '2026-01-03T01:00:00Z';
  const check = {kind:'read' as const,path:file.path};
  for (const [records,state,covered,latest] of [
    [[], 'none',0,null], [[{...receipt,sha256:'old'},{...receipt,sha256:'older',recordedAt:later}],'stale',0,later],
    [[receipt,{...receipt,start:2,end:4}],'partial',4,receipt.recordedAt], [[{...receipt,end:4}],'current',4,receipt.recordedAt]
  ] as const) {
    const files = measureReads([file],records), report = {...storyReport,files:[file],reads:{committed:true,files}};
    assert.deepEqual(files[file.path],{state,covered,latest,readers:records.length ? ['Reader'] : []});
    assert.equal(kindFor(check).read(check,report).state,state === 'current' ? 'met' : 'open');
    assert.equal(kindFor(check).read({...check,path:'absent'},report).state,'unmeasured');
    const record = auditRecord(report,buildFileIndex(report));
    assert.equal(record.understanding?.[state],1);
    assert.equal(record.understanding?.agentLines,null);
  }
  assert.equal(kindFor(check).read(check,storyReport).state,'unmeasured');
});
test('record-reads accepts matching-root receipts, omits notes, deduplicates by reader and protects committed history', async t => {
  const root = mkdtempSync(resolve(tmpdir(),'lens-reads-'));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  git(root,'init','-q');
  const configPath = resolve(root,'config.json'), exportPath = resolve(root,'export.json'), log = resolve(root,'.repo-lens/reads.json');
  writeFileSync(configPath,JSON.stringify({root,name:'test',output:resolve(root,'out'),scope:'test',source:['*.txt'],tests:[],commands:[],churnDays:1,sampleSeed:'s',limitations:[]}));
  const source = 'one\ntwo\n';
  writeFileSync(resolve(root,'actual.txt'),source);
  const records = [{...receipt,path:'actual.txt',sha256:digest(source),notes:'private text',sourceDigest:'snapshot',commit:'c'}];
  const save = (root:string) => writeFileSync(exportPath,JSON.stringify({root,version:1,records}));
  const merge = (name:string) => execFileSync(process.execPath,['scripts/audit.mts','record-reads',configPath,exportPath,'--by',name],{stdio:'pipe'});
  save('different'); assert.throws(() => merge('Lee'),/belong to this repository/);
  writeFileSync(exportPath,JSON.stringify({root,version:1,records:[{...records[0],end:2**53}]}));
  assert.throws(() => merge('Lee'),/Invalid review record|Invalid recorded read/);
  save(root); merge('Lee'); merge('Lee'); merge('Pat');
  const config = JSON.parse(readFileSync(configPath,'utf8'));
  const report = await runAudit(config);
  assert.deepEqual(report.reads?.files['actual.txt'],{state:'current',covered:2,readers:['Lee','Pat'],latest:receipt.recordedAt});
  assert.equal(report.reads?.committed,false);
  assert.equal(report.readReceiptKeys?.length,1);
  const saved = JSON.parse(readFileSync(log,'utf8'));
  assert.deepEqual(saved.reads.map((r:typeof receipt) => r.reader),['Lee','Pat']);
  assert.deepEqual(Object.keys(saved.reads[0]).sort(),Object.keys(receipt).sort());
  assert.doesNotMatch(readFileSync(log,'utf8'),/private text|notes/);
  git(root,'add','.repo-lens/reads.json'); git(root,'-c','user.name=Test','-c','user.email=t@test','-c','commit.gpgsign=false','commit','-qm','snapshot');
  writeFileSync(resolve(root,'actual.txt'),'changed\n');
  const changed = await runAudit({...config,output:resolve(root,'next')});
  assert.equal(changed.reads?.committed,true);
  assert.equal(changed.reads?.files['actual.txt'].state,'stale');
  assert.equal(changed.changes?.understanding?.then.current,1);
  assert.equal(changed.changes?.understanding?.now.stale,1);
  writeFileSync(log,JSON.stringify({...saved,reads:saved.reads.toReversed()}));
  assert.throws(() => merge('Lee'),/append-only/);
  writeFileSync(resolve(root,'.repo-lens/audits.json'),JSON.stringify({version:1,audits:[{commit:'abc',generatedAt:'today',sourceDigest:'d',findings:null,understanding:{current:-1}}]}));
  assert.throws(() => loadAudits(JSON.parse(readFileSync(configPath,'utf8')),[],'d'),/Invalid understanding/i);
});
test('Changes compares Understanding counts and names each missing side', () => {
  const base = {commit:'c',sourceDigest:'d',generatedAt:'today',findings:null};
  const then = {current:1,partial:1,stale:0,none:3,agentLines:null,agentLinesRead:null};
  const now = {...then,none:2,current:2,agentLines:7,agentLinesRead:4};
  const a = {...base,understanding:then}, b = {...base,understanding:now};
  assert.deepEqual(compareAudits(a,b,[]).understanding,{then,now});
  for (const [before,after,side] of [[base,b,'previous'],[a,base,'current'],[base,base,'both']] as const) {
    const delta = compareAudits(before,after,[]);
    assert.equal(delta.understanding,null);
    assert.equal(delta.missing.understanding,side);
  }
});
