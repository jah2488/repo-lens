import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { relative, resolve } from 'node:path';
import { git, type GitText } from '../scripts/run.mts';
import { validateConfig } from '../scripts/audit.mts';
import { inventory } from '../scripts/collect.mts';
import { collectLines, importProvenance } from '../scripts/provenance.mts';
import { parseHistory } from '../scripts/provenance-core.mts';
import type { AuditConfig } from '../scripts/model.mts';

function fixture(t:TestContext) {
  const dir = mkdtempSync(resolve(tmpdir(),'repo-lens-')), root = resolve(dir,'origin');
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  git(dir,'init','-qb','main',root);
  const run = (...args:string[]) => git(root,'-c','user.name=Reader','-c','user.email=r@test','-c','commit.gpgsign=false',...args);
  const write = (path:string,text:string) => writeFileSync(resolve(root,path),text);
  write('a.txt','a\n'); write('b.txt','b\n');
  run('add','.'); run('commit','-qm','first');
  const config:AuditConfig = {root,output:resolve(dir,'out'),source:['*.txt'],tests:[],commands:[],name:'fixture',scope:'text',limitations:[],churnDays:30,sampleSeed:'s',provenance:{humans:['r@test']}};
  return {dir,config,run,write,head:run('rev-parse','HEAD'),missing:resolve(dir,'missing')};
}

test('invalid bblame path',()=>{
  const config = {root:'.',output:'out',source:[],tests:[],commands:[],name:'fixture',scope:'text',limitations:[],churnDays:30,sampleSeed:'s'};
  assert.throws(()=>validateConfig({...config,bblame:' '}),/bblame/);
});

test('a relative repository root resolves from the caller',t=>{
  const {config,head,dir} = fixture(t);
  const bblame = resolve(dir,'fake');
  writeFileSync(bblame,'#!/bin/sh\ntest "$1" -ef . || exit 1\nwhile read -r request; do printf "\\t%s\\n%s 0 1\\n" "$request" '+head+'; done < "$2"',{mode:0o755});
  const cwd = process.cwd();
  try {
    process.chdir(dir);
    const result = collectLines({...config,root:'origin',bblame},inventory(config),{head,known:new Map()});
    assert.deepEqual(result.limitations,[]);
  } finally { process.chdir(cwd); }
});

test('missing program is silent and older Git only loses changed files',t=>{
  const {config,head,write,missing} = fixture(t);
  write('b.txt','edited');
  const run:GitText = (cwd,...args)=>{
    if (args.includes('--contents')) throw Error('fatal: cannot use --contents with final commit object name');
    return git(cwd,...args);
  };
  const result = collectLines({...config,bblame:missing},inventory(config),{head,known:new Map(),run});
  assert.equal(result.lines['a.txt']?.human,1);
  assert.equal(result.lines['b.txt'],null);
  assert.equal(result.limitations.length,1);
  assert.match(result.limitations[0],/newer Git/);
});

test('broken batches fall back to Git and name the failure',t=>{
  const {config,head,dir,missing} = fixture(t);
  const files = inventory(config), options = {head,known:new Map()};
  const expected = collectLines({...config,bblame:missing},files,options);
  assert.deepEqual(expected.limitations,[]);
  const row = (path:string,count=1)=>'\t'+head+'\t'+path+'\n'+head+' 0 '+count+'\n';
  const a = row('a.txt'), b = row('b.txt'), bblame = resolve(dir,'fake');
  for (const output of ['',a,a+b+row('extra'),a+row('b.txt',2),a+b.replace(head+' 0','f'.repeat(head.length)+' 0')]) {
    writeFileSync(bblame,'#!/bin/sh\n'+(output ? "printf '%s' '"+output+"'" : 'exit 1'),{mode:0o755});
    const actual = collectLines({...config,bblame},files,options);
    assert.deepEqual(actual.lines,expected.lines);
    assert.deepEqual(actual.recent,expected.recent);
    assert.match(actual.limitations.join(' '),/bblame/);
  }
});

test('batch counts, Git settings and shared cache',t=>{
  const {config,head,dir,run,missing,write} = fixture(t);
  const files = inventory(config), bblame = resolve(dir,'fake');
  writeFileSync(bblame,'#!/bin/sh\nwhile read -r request; do printf "\\t%s\\n%s 0 1\\n" "$request" '+head+'; done < "$2"',{mode:0o755});
  const report = () => importProvenance({...config,bblame},{files,head,history:parseHistory('',{})});
  assert.match(report().tools[0].detail,/bblame: 2.*git blame: 0/);
  for (const [key,value] of [['diff.algorithm','patience'],['diff.indentHeuristic','false'],['diff.foo.textconv','cat'],['blame.ignoreRevsFile','']]) {
    run('config',key,value);
    assert.match(report().tools[0].detail,/bblame: 0.*git blame: 2/);
    run('config','--unset',key);
  }
  write('.git/info/grafts',head+'\n');
  assert.match(report().tools[0].detail,/bblame: 0.*git blame: 2/);
  rmSync(resolve(config.root,'.git/info/grafts'));
  const other = run('commit-tree',head+'^{tree}','-m','replacement');
  run('replace',head,other);
  const replaced = report();
  assert.match(replaced.tools[0].detail,/bblame: 0.*git blame: 2/);
  assert.deepEqual(replaced.limitations,[]);
  run('replace','-d',head);
  const result = report();
  result.save!();
  assert.deepEqual(collectLines({...config,bblame:missing},files,{head,known:new Map(),run:()=>{throw Error('cache miss');}}).lines['a.txt'],result.data!.files['a.txt'].lines);
});

test('installed bblame matches Git across a merge, rename, mixed bytes, edits, new files and shallow history',t=>{
  if (spawnSync('bblame',[]).error?.message.includes('ENOENT')) return t.skip('missing');
  const {config,dir,run,write,missing} = fixture(t);
  run('checkout','-qb','side');
  run('mv','a.txt','renamed.txt');
  write('crlf.txt','a\r\nb\r\n'); write('empty.txt',''); write('last.txt','last');
  run('add','.'); run('commit','-qm','side\n\nCo-Authored-By: Claude <bot@test>');
  const ignored = run('rev-parse','HEAD');
  run('checkout','-q','main'); write('b.txt','second\n'); run('commit','-qam','main');
  run('merge','-q','--no-edit','side');
  const head = run('rev-parse','HEAD'), shallow = resolve(dir,'clone');
  git(dir,'clone','-q','--depth=2','file://'+config.root,shallow);
  write('b.txt','changed'); write('new.txt','new');
  for (const [root,count] of [[relative(process.cwd(),config.root),4],[shallow,5],[config.root,0]] as const) {
    const settings = {...config,root}, files = inventory(settings), options = {head,known:new Map()};
    const expected = collectLines({...settings,bblame:missing},files,options);
    const actual = collectLines(settings,files,options);
    assert.deepEqual(actual.lines,expected.lines);
    assert.deepEqual(actual.recent,expected.recent);
    assert.deepEqual(actual.limitations,expected.limitations);
    if (count===4) {
      assert.equal(actual.lines['new.txt']?.uncommitted,1);
      if (!actual.limitations.some(s=>s.includes('newer Git'))) assert.equal(actual.lines['b.txt']?.uncommitted,1);
    }
    assert.equal(actual.reads.bblame,count);
    write('ignore',ignored+'\n'); run('config','blame.ignoreRevsFile','ignore');
  }
});
