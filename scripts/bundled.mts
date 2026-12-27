import {existsSync,readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';

export function bundled(root=resolve(import.meta.dirname,'..')){
 const platform=process.platform;
 const glibc=platform==='linux'?(process.report.getReport() as {header:{glibcVersionRuntime?:string}}).header.glibcVersionRuntime:'';
 const [major,minor]=(glibc??'').split('.').map(Number);
 const target=platform==='darwin'&&process.arch==='arm64'?'darwin-arm64':
  platform==='linux'&&process.arch==='x64'&&(major>2||major===2&&minor>=34)?'linux-x86_64':null;
 if(!target)return;
 const key='bin/bflog-'+target,path=resolve(root,key),manifest=resolve(root,'bflog.json');
 if(!existsSync(manifest)&&!existsSync(path))return;
 const expected=JSON.parse(readFileSync(manifest,'utf8'))[key];
 if(!expected||createHash('sha256').update(readFileSync(path)).digest('hex')!==expected)throw Error(key+' checksum mismatch');
 return path;
}
import type {AuditConfig} from './model.mts';
export function bflogCommand(config:AuditConfig, id:string, list?:string) {
  const name = id.slice('bflog-'.length);
  return {id, argv:[config.bflog ?? bundled() ?? 'bflog',...name==='code' ? ['--json','--mass','50'] : [name,'--json'],...list ? ['--also',list] : [],'.'], note:'bflog '+name};
}
