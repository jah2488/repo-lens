import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import type { AuditConfig, SourceFile } from './model.mts';
import type { GitText } from './run.mts';
import { sourceLineCount } from './source-lines.mts';

export type Runs = readonly Readonly<{sha:string;count:number}>[];

export function sameBlob(file:SourceFile,oid:string) {
  const bytes = Buffer.from(file.source);
  return createHash(oid.length === 64 ? 'sha256' : 'sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex') === oid;
}

function compatible(root:string,run:GitText) {
  const keys = run(root,'config','--name-only','--list');
  return !/^(blame\.ignorerevsfile|diff\.(algorithm|indentheuristic|.+\.textconv))$/im.test(keys)
    && !run(root,'for-each-ref','--count=1','--format=%(refname)','refs/replace/')
    && !existsSync(resolve(root,run(root,'rev-parse','--git-path','info/grafts')));
}

function parseBatch(raw:string,head:string,files:readonly SourceFile[]) {
  const result = new Map<SourceFile,Runs>();
  const rows = raw.split('\n');
  let i = 0;
  for (const file of files) {
    if (rows[i++] !== '\t'+head+'\t'+file.path) throw Error('Unexpected or missing file');
    const runs = [];
    let offset = 0;
    while (rows[i] && !rows[i].startsWith('\t')) {
      const match = /^([a-f0-9]+) (\d+) ([1-9]\d*)$/.exec(rows[i++]);
      if (!match || match[1].length !== head.length || /^0+$/.test(match[1]) || Number(match[2]) !== offset) throw Error('Invalid line run');
      const count = Number(match[3]);
      runs.push({sha:match[1],count});
      offset += count;
    }
    if (offset !== sourceLineCount(file.source)) throw Error('Wrong line count for '+file.path);
    result.set(file,runs);
  }
  if (i !== rows.length-1 || rows[i] !== '') throw Error('Unexpected or truncated output');
  return result;
}

export function batchBlame({root,bblame='bblame'}:AuditConfig,head:string,files:readonly SourceFile[],run:GitText) {
  if (!files.length || !compatible(root,run)) return null;
  const folder = mkdtempSync(resolve(tmpdir(),'repo-lens-'));
  try {
    const list = resolve(folder,'requests');
    writeFileSync(list,files.map(file=>head+'\t'+file.path+'\n').join(''));
    const raw = execFileSync(bblame,[resolve(root),list],{cwd:root,encoding:'utf8',stdio:'pipe',maxBuffer:64*1024*1024});
    return parseBatch(raw,head,files);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  } finally { rmSync(folder,{recursive:true,force:true}); }
}
