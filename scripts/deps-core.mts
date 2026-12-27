import {isBuiltin} from 'node:module';
import ts from 'typescript';
import type {Dependencies,Dependency,ImportInventory,Location,SourceFile} from './model.mts';

type Inputs = Readonly<Partial<Record<string,string>>>;
type Reading = Readonly<{data:Dependencies | null; limitations:readonly string[]}>;
type Manifest = Readonly<{direct:readonly Dependency[];transitive:number | null;limitations:readonly string[]}>;
type ObjectValue = Readonly<Record<string,unknown>>;
function object(value:unknown,field:string):ObjectValue {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Expected an object in '+field);
  return value as ObjectValue;
}
const groups = {devDependencies:'dev',peerDependencies:'peer',dependencies:'runtime',optionalDependencies:'optional'} as const;
function declarations(pkg:ObjectValue) {
  const direct = new Map<string,Dependency>();
  for (const [field,group] of Object.entries(groups)) {
    if (!(field in pkg)) continue;
    for (const [name,declared] of Object.entries(object(pkg[field],field))) {
      if (typeof declared !== 'string' || !name) throw Error('Invalid dependency in '+field);
      direct.set(name,{name,declared,group,ecosystem:'npm',resolved:null,imported:null});
    }
  }
  return [...direct.values()];
}
function npmVersions(raw:string,direct:readonly Dependency[]):Manifest {
  const lock = object(JSON.parse(raw),'package-lock.json');
  if (lock.lockfileVersion !== 2 && lock.lockfileVersion !== 3) throw Error('Requires a v2 or v3 packages map');
  const packages = object(lock.packages,'packages');
  const roots = new Set(direct.map(d => 'node_modules/'+d.name));
  const version = (name:string) => {
    const entry = packages['node_modules/'+name];
    if (!entry) return null;
    const item = object(entry,name);
    const target = item.link && typeof item.resolved === 'string' ? packages[item.resolved] : item;
    const v = target && object(target,name).version;
    return typeof v === 'string' ? v : null;
  };
  return {direct:direct.map(d => ({...d,resolved:version(d.name)})),
    transitive:Object.keys(packages).filter(path => /(?:^|\/)node_modules\//.test(path) && !roots.has(path)).length, limitations:[]};
}
function npm(texts:Inputs):Manifest {
  const pkg = object(JSON.parse(texts['package.json']!),'package.json'),direct = declarations(pkg);
  const limits = 'workspaces' in pkg ? ['Dependency manifests are read at the root only.'] : [];
  const others = ['yarn.lock','pnpm-lock.yaml'].filter(name => name in texts);
  if (others.length) limits.push(others.join(', ')+': resolved versions from this lockfile are unmeasured.');
  if (!('package-lock.json' in texts)) return {direct,transitive:null,limitations:limits};
  try { return {...npmVersions(texts['package-lock.json']!,direct),limitations:limits}; }
  catch (error) { return {direct,transitive:null,limitations:[...limits,'Dependency versions in package-lock.json are unmeasured: '+String(error)]}; }
}
function gemVersions(lines:readonly string[]) {
  const versions = new Map<string,Set<string>>();
  let specs = false;
  for (const line of lines) {
    if (/^  specs:$/.test(line)) { specs = true; continue; }
    if (!line.startsWith('    ')) specs = false;
    if (!specs || line.startsWith('      ')) continue;
    const match = /^    ([\w.-]+) \(([^)]+)\)$/.exec(line);
    if (!match) throw Error('Invalid Gemfile.lock spec: '+line);
    const values = versions.get(match[1]) ?? new Set<string>();
    versions.set(match[1],values.add(match[2]));
  }
  return versions;
}
function bundler(texts:Inputs):Manifest {
  const lines = texts['Gemfile.lock']!.split(/\r?\n/),start = lines.indexOf('DEPENDENCIES');
  if (start < 0) throw Error('Missing DEPENDENCIES in Gemfile.lock');
  const versions = gemVersions(lines), direct:Dependency[] = [];
  for (const line of lines.slice(start+1)) {
    if (!line.trim() || /^[A-Z]+(?: [A-Z]+)*$/.test(line)) break;
    const match = /^  ([\w.-]+)(?: \(([^)]+)\))?!?$/.exec(line);
    if (!match) throw Error('Invalid Gemfile.lock declaration: '+line);
    const values = versions.get(match[1]);
    direct.push({name:match[1],declared:match[2] ?? '*',ecosystem:'bundler',group:'runtime',resolved:values?.size === 1 ? [...values][0] : null,imported:null});
  }
  const names = new Set(direct.map(d => d.name));
  return {direct,transitive:[...versions.keys()].filter(n => !names.has(n)).length,
    limitations:['Bundler imports are unmeasured. Gemfile.lock does not record groups; direct gems are listed under runtime.']};
}
const ecosystems = {npm:{file:'package.json',read:npm},bundler:{file:'Gemfile.lock',read:bundler}} satisfies Record<Dependency['ecosystem'],{file:string;read:(texts:Inputs)=>Manifest}>;
function aliasPatterns(raw:string | undefined) {
  if (raw === undefined) return [];
  const result = ts.parseConfigFileTextToJson('tsconfig.json',raw);
  if (result.error) throw Error('Could not parse tsconfig.json');
  const paths:unknown = result.config?.compilerOptions?.paths;
  return paths === undefined ? [] : Object.keys(object(paths,'compilerOptions.paths'));
}
function matchesAlias(name:string,pattern:string) {
  const star = pattern.indexOf('*');
  return star < 0 ? name === pattern : name.startsWith(pattern.slice(0,star)) && name.endsWith(pattern.slice(star+1)) && name.length >= pattern.length-1;
}
const packageName = (name:string) => name.split('/').slice(0,name.startsWith('@') ? 2 : 1).join('/');
type Site = Readonly<{specifier:string;path:string;line:number;role:SourceFile['role']}>;
function packageSites(files:readonly SourceFile[],inventory:ImportInventory) {
  const scripts = files.filter(f => inventory.has(f.path) && /\.[cm]?[jt]sx?$/.test(f.path));
  const sites = scripts.flatMap(file => (inventory.get(file.path) ?? [])
    .filter(s => !s.local && !/^(?:\/|[a-z][\w+.-]*:)/i.test(s.specifier) && !isBuiltin(s.specifier))
    .map(s => ({specifier:s.specifier,path:file.path,line:s.line,role:file.role})));
  const hasSource = scripts.some(f => f.role === 'source') || !files.some(f => f.role === 'source');
  return {sites,complete:hasSource && scripts.length > 0 && scripts.every(f => inventory.get(f.path) != null)};
}
function imports(direct:readonly Dependency[],sites:readonly Site[],{patterns,fallback,complete}:Readonly<{patterns:readonly string[];fallback:boolean;complete:boolean}>) {
  const aliases = new Set<string>(), uses = new Map<string,Map<string,Site>>(), missing = new Map<string,Map<string,Site>>();
  const declared = new Set(direct.filter(d => d.ecosystem === 'npm').map(d => d.name));
  for (const site of sites) {
    const spec = site.specifier;
    if (patterns.some(p => matchesAlias(spec,p))) continue;
    if (fallback && /^(?:@\/|~\/|#)/.test(spec)) { aliases.add(spec); continue; }
    const name = packageName(spec), known = declared.has(name), group = known ? uses : missing, key = known ? name : spec;
    const byPath = group.get(key) ?? new Map<string,Site>();
    if (!byPath.has(site.path)) byPath.set(site.path,site);
    group.set(key,byPath);
  }
  const counted = direct.map(d => {
    if (d.ecosystem !== 'npm' || !complete) return d;
    const paths = [...(uses.get(d.name)?.values() ?? [])], test = paths.filter(s => s.role === 'test').length;
    return {...d,imported:{source:paths.filter(s => s.role === 'source').length,test}};
  });
  const undeclared = [...missing].map(([specifier,paths]) => {
    const first = paths.values().next().value!, example:Location = {path:first.path,line:first.line};
    return {specifier,example,files:paths.size};
  }).sort((a,b) => a.specifier.localeCompare(b.specifier));
  return {direct:counted.sort((a,b) => a.name.localeCompare(b.name)),undeclared,aliases:[...aliases].sort()};
}
export function measureDependencies(texts:Inputs,{files,inventory,nested}:Readonly<{files:readonly SourceFile[];inventory:ImportInventory;nested:boolean}>):Reading {
  const limits = nested ? ['Dependency manifests are read at the root only.'] : [];
  try {
    const manifests = Object.values(ecosystems).filter(e => e.file in texts).map(e => e.read(texts));
    if (!manifests.length) return {data:null,limitations:['No supported dependency manifest was found.',...limits]};
    const direct = manifests.flatMap(m => m.direct), scan = packageSites(files,inventory);
    const notes = manifests.flatMap(m => m.limitations);
    if (!scan.complete && 'package.json' in texts) notes.push('Dependency import counts are unmeasured: the inventory has no complete JS/TS scan.');
    const data = imports(direct,scan.sites,{patterns:aliasPatterns(texts['tsconfig.json']),fallback:!('tsconfig.json' in texts),complete:scan.complete});
    const transitive = manifests.every(m => m.transitive !== null) ? manifests.reduce((n,m) => n+m.transitive!,0) : null;
    return {data:{...data,transitive,importsComplete:scan.complete},limitations:[...new Set([...limits,...notes])]};
  } catch (error) { return {data:null,limitations:['Dependency measurement unmeasured: '+String(error),...limits]}; }
}
