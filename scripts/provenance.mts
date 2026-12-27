import { digest } from './core.mts';
import { batchBlame, sameBlob, type Runs } from './bblame.mts';
import { scopedPaths } from './inventory.mts';
import type { AuditConfig, LineCounts, Origin, OriginCounts, Provenance, SourceFile } from './model.mts';
import { builtInAgents, countBlame, parseBlame, parseHistory, historyFormat, zeroOrigins } from './provenance-core.mts';
import { cutCommits, git, type GitText } from './run.mts';
import { sourceLineCount } from './source-lines.mts';
import { readDerived, writeState } from './state.mts';

type Entry = Readonly<{ path:string; basis:string; lines:LineCounts; recent:OriginCounts; checksum:string }>;
type Cache = Readonly<{ version:1; entries:Readonly<Record<string,readonly Entry[]>> }>;
type FileLines = Readonly<Record<string,LineCounts | null>>;
type RecentLines = Readonly<Record<string,OriginCounts | null>>;
type Attribution = Readonly<{ lines:LineCounts | null; recent:OriginCounts | null }>;
const unread:Attribution = {lines:null,recent:null};
const total = (lines:LineCounts) => lines.agent + lines.human + lines.unknown + lines.uncommitted;
const checksum = (file:SourceFile,basis:string,{lines,recent}:Pick<Entry,'lines' | 'recent'>) => digest(JSON.stringify([file.sha256,file.path,basis,lines.agent,lines.human,lines.unknown,lines.uncommitted,recent.agent,recent.human,recent.unknown]));

function cached(cache:Cache | null,file:SourceFile,basis:string) {
  const bucket = cache?.version === 1 ? cache.entries?.[file.sha256] : null;
  if (!Array.isArray(bucket)) return null;
  const entry:Entry | undefined = bucket.find(e => e?.path === file.path && e.basis === basis);
  if (!entry?.lines || !entry.recent) return null;
  const {lines,recent} = entry;
  if (![lines.agent,lines.human,lines.unknown,lines.uncommitted,recent.agent,recent.human,recent.unknown].every(n => Number.isSafeInteger(n) && n >= 0)) return null;
  return total(lines) === sourceLineCount(file.source) && entry.checksum === checksum(file,basis,entry) ? {lines,recent} : null;
}

type Recent = Readonly<{ commits:ReadonlySet<string> }>;
// The latest commits by date. Where history is cut, the commit at the cut also holds everything older.
function recentCommits(root:string,{head,count,cuts}:Readonly<{head:string;count:number;cuts:readonly string[]}>):Recent {
  const rows = git(root,'log','--date-order','--no-merges','-n',String(count),'--format=%H',head).split('\n').filter(Boolean);
  return {commits:new Set(rows.filter(sha => !cuts.includes(sha)))};
}

export function historicalOrigins(config:AuditConfig,commits:readonly string[],run:GitText) {
  if (!commits.length) return new Map<string,Origin>();
  // Porcelain honors .mailmap. Raw log identities keep old lines consistent with window commits.
  const raw = run({root:config.root,input:commits.join('\n')+'\n'},'log','--no-walk=unsorted','--stdin','-z','--format='+historyFormat);
  return parseHistory(raw,config.provenance).origins;
}

type Blame = Readonly<{head:string;known:ReadonlyMap<string,Origin>;run:GitText}>;
function measureMisses(config:AuditConfig,files:readonly SourceFile[],{head,known,run,recent,cut}:Blame & Readonly<{recent:Recent;cut:boolean}>) {
  const lines = new Map<string,Attribution>(), limitations:string[] = [];
  const failed = (path:string,error:unknown) => {lines.set(path,unread); limitations.push('Blame unmeasured for '+path+': '+String(error));};
  const reads = {bblame:0,git:0};
  if (!files.length) return {lines,limitations,reads};
  // A path absent at the audited commit consists entirely of working-tree lines.
  const tracked = new Map<string,string>();
  try {
    for (const row of run(config.root,'ls-tree','-r','-z',head,'--','.').split('\0')) {
      const tab = row.indexOf('\t');
      if (tab >= 0) tracked.set(row.slice(tab+1),row.slice(0,tab).split(' ')[2]);
    }
  } catch (error) { for (const f of files) failed(f.path,error); return {lines,limitations,reads}; }
  const unchanged = new Set(files.filter(f=>tracked.has(f.path) && sameBlob(f,tracked.get(f.path)!)));
  const blame = new Map<SourceFile,Runs>();
  let origins = known;
  const loadOrigins = (runs:Iterable<Runs>) => {
    const missing = [...new Set([...runs].flat().map(c=>c.sha).filter(sha=>!/^0+$/.test(sha) && !origins.has(sha)))];
    if (missing.length) origins = new Map([...origins,...historicalOrigins(config,missing,run)]);
  };
  try {
    const batch = batchBlame(config,head,[...unchanged].filter(f=>!/[\r\n]/.test(f.path)),run);
    if (batch) {
      loadOrigins(batch.values());
      for (const runs of batch.values()) countBlame(runs,origins);
      for (const [file,runs] of batch) blame.set(file,runs);
      reads.bblame = batch.size;
    }
  } catch (error) { limitations.push('bblame failed, using git blame: '+String(error)); }
  for (const file of files) {
    if (blame.has(file)) continue;
    if (!tracked.has(file.path)) { lines.set(file.path,{lines:{...zeroOrigins(),uncommitted:sourceLineCount(file.source)},recent:zeroOrigins()}); continue; }
    try {
      const raw = unchanged.has(file)
        ? run(config.root,'blame','--line-porcelain',head,'--',file.path)
        : run({root:config.root,input:file.source},'blame','--line-porcelain','--contents','-',head,'--',file.path);
      blame.set(file,parseBlame(raw));
      reads.git++;
    } catch (error) {
      failed(file.path,String(error).includes('cannot use --contents with final commit object name') ? 'Changed files require a newer Git. '+String(error) : error);
    }
  }
  try { loadOrigins(blame.values()); }
  catch (error) { limitations.push('Blame commit metadata unavailable: '+String(error)); }
  for (const [file,commits] of blame) {
    try {
      const counts = countBlame(commits,origins);
      if (total(counts) !== sourceLineCount(file.source)) throw Error('Blamed line count differs from captured source');
      const {agent,human,unknown} = countBlame(commits.filter(c => recent.commits.has(c.sha)),origins);
      lines.set(file.path,{lines:cut ? null : counts,recent:{agent,human,unknown}});
    } catch (error) { failed(file.path,error); }
  }
  if (cut) limitations.push('Git history is cut, so all-time attribution is unmeasured. Recent attribution covers only the commits that were fetched.');
  return {lines,limitations,reads};
}

export function collectLines(config:AuditConfig,inventory:readonly SourceFile[],{head,known,run = git,recent:count = 500}:Omit<Blame,'run'> & {run?:GitText;recent?:number}) {
  const files = inventory.filter(f => f.role === 'source');
  const state = readDerived<Cache>(config,{files:inventory},'blame.json');
  if (scopedPaths(config,[state.local]).length) throw Error('Exclude '+state.local+' from the source scope.');
  const basis = digest(JSON.stringify([head,'whole tokens',count,builtInAgents,config.provenance?.agents ?? [],config.provenance?.humans ?? []]));
  let cuts:readonly string[], recent:Recent;
  try {
    cuts = cutCommits(config.root);
    recent = recentCommits(config.root,{head,count,cuts});
  }
  catch (error) {
    const none = Object.fromEntries(files.map(f => [f.path,null]));
    return {lines:none as FileLines,recent:none as RecentLines,recentCommits:0,reads:{bblame:0,git:0},
      limitations:['Blame unmeasured: could not read Git history: '+String(error)],save:() => {}};
  }
  const cacheable = !cuts.length;
  const hits = files.map(file => [file.path,cacheable ? cached(state.working,file,basis) : null] as const);
  const lines = new Map(hits.map(([path,hit]) => [path,hit ?? unread])), misses = files.filter(f => !lines.get(f.path)!.lines);
  const result = measureMisses(config,misses,{head,known,run,recent,cut:!cacheable});
  for (const [path,counts] of result.lines) lines.set(path,counts);
  const entries = new Map<string,Entry[]>();
  for (const f of files) {
    const {lines:counts,recent} = lines.get(f.path)!;
    if (counts && recent) {
      const entry = {path:f.path,basis,lines:counts,recent,checksum:checksum(f,basis,{lines:counts,recent})};
      const bucket = entries.get(f.sha256) ?? [];
      bucket.push(entry); entries.set(f.sha256,bucket);
    }
  }
  const save = () => { if (cacheable && misses.length) writeState(config,'blame.json',{value:{version:1,entries:Object.fromEntries(entries)},expected:state.raw,mode:'replace'}); };
  const pick = <K extends keyof Attribution>(key:K) => Object.fromEntries([...lines].map(([path,item]) => [path,item[key]])) as Readonly<Record<string,Attribution[K]>>;
  return {lines:pick('lines'),recent:pick('recent'),recentCommits:recent.commits.size,limitations:result.limitations,reads:result.reads,save};
}

function blameStatus(enabled:boolean,sources:readonly SourceFile[],{lines,recent}:Partial<Readonly<{lines:FileLines;recent:RecentLines}>>) {
  if (!enabled) return 'off';
  const read = sources.filter(f => lines?.[f.path]).length;
  return !read ? sources.some(f => recent?.[f.path]) ? 'partial' : 'unmeasured' : read === sources.length ? 'measured' : 'partial';
}

export function importProvenance(config:AuditConfig,{head,files,history}:Readonly<{head:string;files:readonly SourceFile[];history:ReturnType<typeof parseHistory> | null}>) {
  const policy = config.provenance, agents = [...builtInAgents,...policy?.agents ?? []], humans = policy?.humans ?? [];
  const detail = 'Agent patterns: '+agents.join(', ')+'. Human patterns: '+(humans.join(', ') || 'none configured')+'.';
  const tools = [{name:'Git provenance',version:'1',status:history ? 'measured' : 'unmeasured',detail}];
  if (!history) return {data:null,tools,limitations:[],save:undefined};
  const enabled = !config.asOf && policy?.blame !== false;
  const measured = enabled ? collectLines(config,files,{head,known:history.origins}) : null;
  if (measured) tools[0].detail += ' Files read by bblame: '+measured.reads.bblame+', git blame: '+measured.reads.git+'.';
  const sources = files.filter(f => f.role === 'source');
  const blame = blameStatus(enabled,sources,measured ?? {});
  const data:Provenance = {window:history.window,humansConfigured:!!humans.length,blame,...(measured?.recentCommits && {recentCommits:measured.recentCommits}),
    files:Object.fromEntries(files.map(f => [f.path,{commits:history.files.get(f.path) ?? zeroOrigins(),lines:measured?.lines[f.path] ?? null,recent:measured?.recent[f.path] ?? null}]))};
  return {data,tools,limitations:measured?.limitations ?? [],save:measured?.save};
}
