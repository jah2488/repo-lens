import { sourceLineCount } from './source-lines.mts';
import { analyzeJavaScript } from './js-metrics.mts';
import type { Report, FunctionMetric } from './model.mts';

const languages = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|rb|rake|py|rs|go|swift|c|h|kt|scala|php|java|cs|dart|cc|cpp|cxx|hpp|blood)$/;
export const reports = [
  {run:'bflog-unused', format:'unused-exports', reads:(path:string) => languages.test(path) && !path.endsWith('.d.ts')},
  ...['calls','inputs'].map(name => ({run:'bflog-'+name, format:'sarif' as const, reads:(path:string) => /\.(rb|rake)$/.test(path)})),
] as const;

export function bflogScope(input:unknown, report:typeof reports[number], files:Report['files']) {
  const data = input as {version:string; skipped:string[]; runs:{properties:{skipped:string[]}; tool:{driver:{version?:string;semanticVersion?:string}}}[]};
  const run = report.format === 'sarif' ? data.runs[0] : undefined;
  const skipped = run ? run.properties.skipped : data.skipped;
  if (!Array.isArray(skipped) || skipped.some(path => typeof path !== 'string')) throw Error('Invalid bflog skipped files');
  const omitted = new Set(skipped);
  // inputs leaves tests out and does not list them as skipped.
  const eligible = files.filter(f => report.reads(f.path) && !(report.run==='bflog-inputs' && f.role==='test')).map(f=>f.path);
  const paths = eligible.filter(path => !omitted.has(path));
  const version = run ? run.tool.driver.version ?? run.tool.driver.semanticVersion ?? 'unknown' : data.version;
  const skippedPaths = eligible.filter(path => omitted.has(path));
  return {paths,version,skippedPaths,incomplete:skippedPaths.length > 0};
}

type RawFunction = {path:string; name:string; line:number; endLine:number; column:number; cyclomatic:number; cognitive:number; tokens:number; codeLines:number; parameters:number} & NonNullable<FunctionMetric['bflog']>;
export type CodeReport = {version:string; skipped:string[]; functions:RawFunction[]; duplicates:NonNullable<Report['duplicates']>};
const javascript = /\.[cm]?[jt]sx?$/;

export function codeFunctions(path:string, source:string, rows:RawFunction[]) {
  const js = javascript.test(path);
  const functions:FunctionMetric[] = rows.toSorted((a,b)=>a.line-b.line || a.column-b.column).map(
    ({name,line,endLine,cyclomatic,cognitive,tokens,codeLines,parameters,score,assignments,branches,calls}) =>
      ({name,line,endLine,complexity:cyclomatic,cognitive,tokens,nloc:codeLines,parameters,...js ? {} : {bflog:{score,assignments,branches,calls}}}));
  if (!js) return {functions,mismatch:false};
  // Both lists are in source order. Match within spans even when nested bodies end on different lines.
  const explanations = analyzeJavaScript(path,source);
  const span = (f:{line:number;endLine:number})=>f.line+':'+f.endLine;
  const spans = new Map<string,typeof explanations>();
  for (const fn of explanations) {
    if (!spans.has(span(fn))) spans.set(span(fn),[]);
    spans.get(span(fn))!.push(fn);
  }
  const pairs = functions.map(fn=>spans.get(span(fn))?.shift());
  if (functions.length!==explanations.length || pairs.some(p=>!p)) return {functions,mismatch:true};
  return {functions:functions.map((fn,i)=>({...fn,...pairs[i]})),mismatch:false};
}

export function codeReadings(data:CodeReport,files:Report['files']) {
  const source = files.filter(f=>f.role==='source');
  const scope = bflogScope(data,reports[0],source);
  const paths = new Set(scope.paths);
  const lines = new Map(source.map(file=>[file.path,sourceLineCount(file.source)]));
  const retained = ({path,line,endLine=line}:{path:string;line:number;endLine?:number})=>{
    if (!paths.has(path)) return false;
    if (!Number.isInteger(line) || !Number.isInteger(endLine) || line<1 || endLine<line || endLine>lines.get(path)!)
      throw Error('Invalid bflog span in '+path+':'+line+'-'+endLine);
    return true;
  };
  const readings = new Map<string,FunctionMetric[]>();
  const limitations = scope.skippedPaths.map(path=>'bflog skipped '+path+'.');
  const rows = new Map<string,RawFunction[]>();
  for (const fn of data.functions) {
    if (!retained(fn)) continue;
    if (!rows.has(fn.path)) rows.set(fn.path,[]);
    rows.get(fn.path)!.push(fn);
  }
  for (const file of source) if (paths.has(file.path)) {
    const {functions,mismatch} = codeFunctions(file.path,file.source,rows.get(file.path) ?? []);
    readings.set(file.path,functions);
    if (mismatch) limitations.push(file.path+': TypeScript and bflog function spans differ. Flog TS is unavailable.');
  }
  const duplicates = data.duplicates.map(({mass,identical,locations})=>({mass,identical,locations:locations.filter(retained)}))
    .filter(group=>group.locations.length>=2).sort((a,b)=>b.mass-a.mass);
  const incomplete = source.some(f=>!paths.has(f.path) && !f.path.endsWith('.d.ts'));
  const tools = [
    {...scope,incomplete,name:'bflog-code',family:'duplication' as const,status:'measured',detail:'Function metrics and duplicate groups of mass 50 or greater.'},
    {name:'Flog TS',version:'flog-ts/1',status:limitations.length>scope.skippedPaths.length?'partial':'measured',detail:'Explained JS and TS scores for paired functions.'},
  ];
  return {data:{readings,duplicates},limitations,tools};
}

export const architectureCommands = ['deps','purity','paths','cohesion'] as const;
type Place = {path:string;line:number};
type Link = Place & {to:string};
type Method = {name:string;line:number};
type Unit = Place & {name:string;kind:string;methods:number;parts:Method[][];guessedGroups?:{methods:Method[]}[]};
type Dependencies = {
  links:Link[]; hubs:{path:string;usedBy:number;uses:number}[];
  against:{links:Link[];otherWay:number}[];
  knots:{files:string[];circle:Link[];without?:{path:string;largestLeft:number}}[];
};
type Purity = {
  modules:{path:string;name:string;functions:number;guess:number;worst:number}[];
  functions:(Place & {name:string;guess:string;worst:string;decisions:number;effects:number;why:string})[];
  mixed:number[];
};
type Paths = {
  objects:{object:string;files:number;things:{name:string}[];locations:Place[]}[];
  shortcuts:(Place & {spelledOut:string;shortcut:string;locations:Place[]})[];
};
export function architectureReadings(paths:string[],read:(key:typeof architectureCommands[number])=>unknown) {
  const inventory = new Set(paths);
  function part<T>(key:typeof architectureCommands[number],project:(raw:unknown,has:(path:string)=>boolean)=>T) {
    try {
      const raw = read(key) as {skipped:string[]} | undefined;
      if (!raw) return {status:'unmeasured' as const};
      if (!Array.isArray(raw.skipped)) throw Error('Missing skipped files');
      const skipped = raw.skipped.filter(path=>inventory.has(path));
      const omitted = new Set(skipped);
      return {status:'measured' as const,skipped,data:project(raw,path=>inventory.has(path) && !omitted.has(path))};
    } catch { return {status:'failed' as const}; }
  }
  const deps = part('deps',(raw,has)=>{
    const d = raw as Dependencies;
    const index = new Map(paths.map((path,i)=>[path,i]));
    const visible = (l:Link)=>has(l.path) && has(l.to);
    const edge = ({path,line,to}:Link)=>({path,line,to});
    return {
      paths,links:d.links.filter(visible).map(({path,line,to})=>[index.get(path)!,line,index.get(to)!] as const),
      against:d.against.flatMap(({links,otherWay})=>links.filter(visible).map(l=>({...edge(l),count:links.length,otherWay}))),
      knots:d.knots.map(({files,circle,without})=>({files:files.filter(has),size:files.length,
        circle:circle.every(visible)?circle.map(({path,line})=>({path,line})):[],without:without && has(without.path)?without:undefined})).filter(k=>k.files.length),
      hubs:d.hubs.filter(h=>has(h.path)).slice(0,20),
    };
  });
  const members = (set:Method[])=>set.map(({name,line})=>({name,line}));
  const purity = part('purity',(raw,has)=>{
    const p = raw as Purity;
    const counts:Record<string,Record<string,number>> = Object.create(null);
    for (const {path,guess} of p.functions) if (has(path)) {
      const levels = counts[path] ??= Object.create(null);
      levels[guess] = (levels[guess] ?? 0)+1;
    }
    const modules = p.modules.filter(m=>has(m.path) && m.functions>=5).map(({path,name,functions,guess,worst})=>({path,name,functions,guess,worst}));
    const mixed = p.mixed.map(i=>p.functions[i]).filter(f=>has(f.path)).slice(0,20)
      .map(({path,name,line,decisions,effects,guess,worst,why})=>({path,name,line,decisions,effects,guess,worst,why}));
    return {counts,modules,mixed};
  });
  const objects = part('paths',(raw,has)=>{
    const p = raw as Paths;
    const visible = (loc:Place)=>has(loc.path);
    return {
      objects:p.objects.map(({object,files,things,locations})=>({object,files,names:things.map(t=>t.name),locations:locations.filter(visible)})).filter(o=>o.locations.length),
      shortcuts:p.shortcuts.filter(visible).map(s=>({...s,locations:s.locations.filter(visible)})).filter(s=>s.locations.length),
    };
  });
  const cohesion = part('cohesion',(raw,has)=>(raw as {units:Unit[]}).units
    .filter(u=>has(u.path))
    .map(({path,name,line,kind,methods,parts,guessedGroups})=>{
      const ordered = parts.toSorted((a,b)=>b.length-a.length);
      const separate = ordered.slice(1).filter(set=>set.length>1);
      return {path,name,line,kind,methods,together:ordered[0]?.length??0,
        parts:separate.map(members),groups:guessedGroups?.map(g=>members(g.methods))};
    })
    .filter(u=>u.parts.length || u.groups?.length)
    .sort((a,b)=>b.parts.flat().length-a.parts.flat().length));
  return {deps,purity,paths:objects,cohesion};
}
export type Architecture = Partial<ReturnType<typeof architectureReadings>>;
