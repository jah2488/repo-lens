import {sourcePath,sourceLineCount} from './core.mts';
import type {Mutation,SourceFile} from './model.mts';

type Outcome = Exclude<keyof Mutation,'survivors'>;
const outcomes:ReadonlyMap<string,Outcome> = new Map([['Killed','killed'],['Survived','survived'],['NoCoverage','noCoverage'],['Timeout','timeout']]);
const object = (v:unknown):v is Readonly<Record<string,unknown>> => !!v && typeof v === 'object' && !Array.isArray(v);
function description(row:Readonly<Record<string,unknown>>,lines:number):Mutation['survivors'][number] {
  const loc = row.location;
  if (!object(loc) || !object(loc.start) || !object(loc.end)) throw Error('Missing mutant location');
  const line = loc.start.line,endLine = loc.end.line;
  if (typeof line !== 'number' || typeof endLine !== 'number' || !Number.isSafeInteger(line) || !Number.isSafeInteger(endLine) || line < 1 || endLine < line || endLine > lines) throw Error('Invalid mutant range');
  if (typeof row.mutatorName !== 'string' || (row.replacement !== undefined && typeof row.replacement !== 'string')) throw Error('Invalid mutant description');
  return {line,endLine,mutator:row.mutatorName,...(row.replacement !== undefined && {replacement:row.replacement})};
}
function eligible(rows:readonly unknown[]) {
  return rows.flatMap(row => {
    if (!object(row) || typeof row.status !== 'string') throw Error('Missing mutant status');
    const outcome = outcomes.get(row.status);
    return outcome ? [{row,outcome}] : [];
  });
}
function summarize(rows:ReturnType<typeof eligible>,file:SourceFile):Mutation | null {
  const counts = {killed:0,survived:0,noCoverage:0,timeout:0}, survivors:Mutation['survivors'][number][] = [];
  const lines = sourceLineCount(file.source);
  for (const {row,outcome} of rows) {
    const detail = description(row,lines);
    counts[outcome]++;
    if (outcome === 'survived') survivors.push(detail);
  }
  return Object.values(counts).some(Boolean) ? {...counts,survivors} : null;
}
export function parseStryker(raw:string,root:string,files:readonly SourceFile[]) {
  const report:unknown = JSON.parse(raw);
  if (!object(report) || !object(report.files)) throw Error('Expected a Stryker files object');
  const inventory = new Map(files.map(f => [f.path,f])), data = new Map<string,Mutation | null>();
  let outside = 0, mismatched = 0;
  for (const [name,entry] of Object.entries(report.files)) {
    if (!object(entry) || !Array.isArray(entry.mutants)) throw Error('Expected mutants array for '+name);
    const rows = eligible(entry.mutants);
    let path:string;
    try { path = sourcePath(name,root); } catch { outside += rows.length; continue; }
    const file = inventory.get(path);
    if (!file) { outside += rows.length; continue; }
    if (data.has(path)) throw Error('Duplicate mutation path: '+path);
    if (entry.source !== undefined && entry.source !== file.source) {
      mismatched++;
      data.set(path,null);
    } else data.set(path,summarize(rows,file));
  }
  const limitations = outside ? [outside+(outside === 1 ? ' mutant outside the inventory was dropped.' : ' mutants outside the inventory were dropped.')] : [];
  if (mismatched) limitations.push(mismatched+' file(s) had different mutation source and remain unmeasured.');
  return {data,limitations};
}
