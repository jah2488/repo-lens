import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { git, type GitText } from '../scripts/run.mts';
import { inventory, parseChurn } from '../scripts/collect.mts';
import { runAudit } from '../scripts/audit.mts';
import type { AuditConfig } from '../scripts/model.mts';

test('agent participation wins across author, committer and trailers; humans require explicit recognition', async () => {
  const { classifyCommit } = await import('../scripts/provenance-core.mts');
  const policy = {humans:['reader@test'],agents:['build owl']};
  for (const pattern of ['CLAUDE','Anthropic','Codex','OpenAI','Copilot','Cursor','Devin','Aider','Gemini','tool[bot]','noreply@anthropic.com','Build Owl']) {
    for (const field of ['author','committer','coauthors']) {
      assert.equal(classifyCommit({author:'Reader <reader@test>',committer:'maintainer',coauthors:[],[field]:field === 'coauthors' ? [pattern] : pattern},policy),'agent');
    }
  }
  const identity = {author:'Reader <reader@test>',committer:'Maintainer',coauthors:[]};
  const pat = {...identity,author:'Pat <pat@precursor.test>'};
  assert.equal(classifyCommit(pat,{}),'unknown','precursor contains no agent token');
  assert.equal(classifyCommit(pat,{agents:['cursor']}),'agent');
  assert.equal(classifyCommit(identity,policy),'human');
  assert.equal(classifyCommit(identity,{}),'unknown');
  assert.equal(classifyCommit({...identity,author:'A Robot'},{agents:['[bot]']}),'unknown');
});

test('one real churn log preserves numstat and classifies current, historical and working lines', async t => {
  const root = mkdtempSync(resolve(tmpdir(),'lens-origin-'));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  git(root,'init','-q');
  const commit = (msg:string) => git(root,'-c','user.name=Reader','-c','user.email=reader@test','-c','commit.gpgsign=false','commit','-qm',msg);
  const path = resolve(root,'code.txt');
  writeFileSync(path,'first\n'); git(root,'add','code.txt'); commit('first\n\nCo-Authored-By: Claude <agent@test>');
  writeFileSync(path,'first\nsecond\n'); git(root,'add','code.txt'); commit('second');
  writeFileSync(path,'first\nsecond\nworking\n');
  writeFileSync(resolve(root,'new.txt'),'new\n');
  writeFileSync(resolve(root,'copy.txt'),'first\nsecond\nworking\n');
  const config:AuditConfig = {root,output:resolve(root,'out'),source:['*.txt'],tests:[],commands:[],name:'fixture',scope:'text',limitations:[],churnDays:30,sampleSeed:'s',provenance:{humans:['reader@test']}};
  const report = await runAudit(config);
  assert.deepEqual(report.activity, { folders: {}, editGroups: [] }, 'a fresh audit with only root files and solo edits has measured empty activity');
  assert.deepEqual(report.provenance?.window,{agent:1,human:1,unknown:0});
  const measured = report.provenance!.files['code.txt'];
  assert.deepEqual(measured.commits,report.provenance!.window);
  assert.deepEqual(measured.lines,{agent:1,human:1,unknown:0,uncommitted:1});
  assert.deepEqual(report.provenance!.files['new.txt'].lines,{agent:0,human:0,unknown:0,uncommitted:1});
  assert.deepEqual(report.provenance!.files['copy.txt'].lines,{agent:0,human:0,unknown:0,uncommitted:3});
  const raw = readFileSync(resolve(config.output,'evidence/churn.log'),'utf8');
  assert.deepEqual(parseChurn(raw),parseChurn(git(root,'log','--no-merges','--no-renames','--format=%H','--numstat','-z','HEAD')));
  assert.deepEqual(report.files.find(f => f.path === 'code.txt')?.churn,{commits:2,added:2,deleted:0});
  assert.deepEqual(report.files.find(f => f.path === 'code.txt')?.weekly,[0,0,0,0,2],'both commits fall in the newest of five weeks');
  assert.deepEqual(report.files.find(f => f.path === 'new.txt')?.weekly,[0,0,0,0,0],'an uncommitted file has a measured, empty history');
  assert.equal(Date.parse(report.churnEnd!) - Date.parse(report.churnSince),30 * 86400000,'the report states where its churn window ends');
  assert.deepEqual(report.trend?.points.map(p => [p.commit,p.findings]),[[report.commit,null]]);
  const { collectLines } = await import('../scripts/provenance.mts');
  const head = report.commit;
  const calls:string[][] = [];
  const trace:GitText = (cwd,...args) => { calls.push(args); return git(cwd,...args); };
  const lines = () => { const result = collectLines(config,inventory(config),{head,known:new Map(),run:trace}); result.save(); return result; };
  assert.deepEqual(lines().lines['code.txt'],measured.lines);
  assert.equal(calls.filter(args => args.includes('blame')).length,0);
  writeFileSync(resolve(root,'.mailmap'),'Codex <agent@test> Reader <reader@test>\n');
  writeFileSync(path,'first\nsecond\nmoved\nnew\n');
  assert.deepEqual(lines().lines['code.txt'],{agent:1,human:1,unknown:0,uncommitted:2});
  assert.equal(calls.filter(args => args.includes('blame')).length,1);
  assert.equal(calls.filter(args => args.includes('log')).length,1);
  const cachePath = resolve(root,'.repo-lens/blame.json');
  writeFileSync(cachePath,'{');
  assert.deepEqual(lines().lines['new.txt'],{agent:0,human:0,unknown:0,uncommitted:1});
  const cache = JSON.parse(readFileSync(cachePath,'utf8'));
  const hash = inventory(config).find(f => f.path === 'code.txt')!.sha256;
  writeFileSync(cachePath,JSON.stringify({...cache,entries:{...cache.entries,[hash]:{invalid:true}}}));
  const broken = collectLines(config,inventory(config),{head,known:new Map(),run:(cwd,...args) => {
    if (args.includes('blame')) throw Error('fixture blame failure');
    return git(cwd,...args);
  }});
  assert.equal(broken.lines['code.txt'],null);
  assert.match(broken.limitations.join(' '),/code.txt.*fixture blame failure/);
  const missingTree = collectLines(config,inventory(config),{head,known:new Map(),run:(cwd,...args) => {
    if (args.includes('ls-tree')) throw Error('unavailable tree');
    return git(cwd,...args);
  }});
  assert.equal(missingTree.lines['code.txt'],null);
  assert.match(missingTree.limitations.join(' '),/code.txt.*unavailable tree/);
  const probe = collectLines(config,inventory(config),{head,known:new Map(),run:() => { throw Error('shallow probe failed'); }});
  assert.equal(probe.lines['code.txt'],null);
  assert.match(probe.limitations.join(' '),/shallow probe failed/);
  const off = await runAudit({...config,output:resolve(root,'off'),provenance:{blame:false}});
  assert.equal(off.provenance?.blame,'off');
  assert.equal(off.provenance?.files['code.txt'].lines,null);
  const history = await runAudit({...config,output:resolve(root,'historical'),asOf:new Date().toISOString()});
  assert.equal(history.provenance?.files['code.txt'].lines,null);
  assert.deepEqual(history.provenance?.window,report.provenance!.window);
  const clone = resolve(root,'shallow');
  git(root,'clone','--depth','1','--no-local',root,clone);
  const shallowConfig = {...config,root:clone,output:resolve(clone,'first')};
  const shallow = await runAudit(shallowConfig);
  assert.equal(shallow.provenance?.files['code.txt'].lines,null,'a cut history cannot say who wrote its oldest lines');
  git(clone,'fetch','--unshallow');
  const deep = await runAudit({...shallowConfig,output:resolve(clone,'second')});
  assert.equal(deep.provenance?.files['code.txt'].lines?.agent,1);
});
