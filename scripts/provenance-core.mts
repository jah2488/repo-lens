import type { GitActivity, LineCounts, Origin, OriginCounts, ProvenanceConfig, SourceFile } from './model.mts';

type Identity = Readonly<{author:string; committer:string; coauthors:readonly string[]}>;
export const builtInAgents = ['claude','anthropic','codex','openai','copilot','cursor','devin','aider','gemini','[bot]','noreply@anthropic.com'] as const;
export const zeroOrigins = (): OriginCounts => ({agent:0,human:0,unknown:0});
export const trailerFormat = '%(trailers:key=Co-Authored-By,valueonly,unfold,separator=%x0a)';
export const historyFormat = 'origin:%H%x00%ct%x00%an <%ae>%x00%cn <%ce>%x00' + trailerFormat;
// `scope` names the paths whose folder activity and joint edits are wanted; without it only per-file counts are kept.
export type ChurnWindow = Readonly<{ end: number; weeks: number; scope?: ReadonlySet<string> }>;
const weekMs = 7 * 86400000;

export function validateProvenance(policy:ProvenanceConfig | undefined):void {
  if (policy === undefined) return;
  const patterns = (v:unknown) => v === undefined || Array.isArray(v) && v.every(p => typeof p === 'string' && p.trim());
  if (!policy || typeof policy !== 'object' || Array.isArray(policy) || !patterns(policy.agents) || !patterns(policy.humans) || (policy.blame !== undefined && typeof policy.blame !== 'boolean')) throw Error('Invalid provenance configuration');
}

export function classifyCommit(identity: Identity, policy: ProvenanceConfig = {}): Origin {
  const identities = [identity.author,identity.committer,...identity.coauthors].map(s => s.toLowerCase());
  const matches = (patterns: readonly string[]) => patterns.some(p => p.trim() && identities.some(s => s.includes(p.trim().toLowerCase())));
  const tokens = new Set(identities.flatMap(s => s.split(/[^\p{L}\p{N}]+/u)));
  if (builtInAgents.some(p => tokens.has(p) || (/[^a-z0-9]/.test(p) && matches([p]))) || matches(policy.agents ?? [])) return 'agent';
  return matches(policy.humans ?? []) ? 'human' : 'unknown';
}

type CommitPaths = { week: number; paths: string[] };

function ancestors(path: string): string[] {
  const folders: string[] = [];
  for (let slash = path.indexOf('/'); slash >= 0; slash = path.indexOf('/', slash + 1)) folders.push(path.slice(0, slash));
  return folders;
}

function gitActivity(scope: ReadonlySet<string>, commits: readonly CommitPaths[], weeks: number): GitActivity {
  const folders = new Map<string, number[]>();
  for (const path of scope) for (const folder of ancestors(path)) {
    if (!folders.has(folder)) folders.set(folder, Array<number>(weeks).fill(0));
  }
  const jointEdits = new Map<string, number[]>();
  for (const [index, { paths, week }] of commits.entries()) {
    for (const folder of new Set(paths.flatMap(ancestors))) folders.get(folder)![week]++;
    if (paths.length < 2) continue;
    for (const path of paths) {
      const edits = jointEdits.get(path) ?? [];
      edits.push(index);
      jointEdits.set(path, edits);
    }
  }
  // Paths with the same commit list have identical co-edit counts. Keep bulk edits compact.
  const groups = new Map<string, { paths: string[]; commits: number[] }>();
  for (const path of [...jointEdits.keys()].sort()) {
    const edits = jointEdits.get(path)!;
    if (edits.length < 2) continue;
    const key = edits.join(',');
    const group = groups.get(key) ?? { paths: [], commits: edits };
    group.paths.push(path);
    groups.set(key, group);
  }
  return { folders: Object.fromEntries(folders), editGroups: [...groups.values()] };
}

export function parseHistory(raw:string, policy:ProvenanceConfig = {}, span?:ChurnWindow) {
  const scope = span?.scope;
  const window = {...zeroOrigins()}, origins = new Map<string,Origin>(), files = new Map<string,OriginCounts>();
  const churn = new Map<string,NonNullable<SourceFile['churn']>>();
  const weekly = new Map<string,readonly number[]>();
  const fields = raw.split('\0');
  const commits: CommitPaths[] = [];
  let origin:Origin | null = null, week:number | null = null;
  for (let i = 0; i < fields.length; i++) {
    const entry = fields[i];
    if (/^origin:[a-f0-9]{40,64}$/.test(entry)) {
      // Weeks count back from the window's end, so the newest week is whole and a short remainder falls in the oldest.
      week = span ? span.weeks - 1 - Math.min(span.weeks - 1, Math.max(0, Math.floor((span.end - Number(fields[++i]) * 1000) / weekMs))) : (i++, null);
      if (scope && week !== null) commits.push({ week, paths: [] });
      origin = classifyCommit({author:fields[++i],committer:fields[++i],coauthors:fields[++i].split('\n')},policy);
      origins.set(entry.slice(7),origin);
      window[origin]++;
      continue;
    }
    const stat = entry.match(/^\n*(\d+|-)\t(\d+|-)\t([\s\S]+)$/);
    if (!stat) continue;
    const [,added,deleted,path] = stat, prev = churn.get(path) ?? {commits:0,added:0,deleted:0};
    if (scope?.has(path)) commits.at(-1)?.paths.push(path);
    churn.set(path,{commits:prev.commits+1,added:prev.added+(Number(added)||0),deleted:prev.deleted+(Number(deleted)||0)});
    if (span && week !== null) weekly.set(path,(weekly.get(path) ?? Array<number>(span.weeks).fill(0)).map((n,at) => at === week ? n + 1 : n));
    if (origin) {
      const counts = files.get(path) ?? zeroOrigins();
      files.set(path,{...counts,[origin]:counts[origin]+1});
    }
  }
  const activity = scope && span ? gitActivity(scope, commits, span.weeks) : undefined;
  return {window,origins,files,churn:Object.fromEntries(churn),weekly:Object.fromEntries(weekly),activity};
}

type BlameCommit = Readonly<{sha:string; author:string; committer:string; count:number}>;
export function parseBlame(raw:string): readonly BlameCommit[] {
  const commits = new Map<string,BlameCommit>();
  let sha = '', author = '', committer = '';
  for (const line of raw.split('\n')) {
    const header = line.match(/^([0-9a-f]{40,64}) \d+ \d+(?: \d+)?$/);
    if (header) { sha = header[1]; author = ''; committer = ''; }
    else if (line.startsWith('author ')) author = line.slice(7);
    else if (line.startsWith('author-mail ')) author += ' '+line.slice(12);
    else if (line.startsWith('committer ')) committer = line.slice(10);
    else if (line.startsWith('committer-mail ')) committer += ' '+line.slice(15);
    else if (line.startsWith('filename ')) commits.set(sha,{sha,author,committer,count:(commits.get(sha)?.count ?? 0)+1});
  }
  return [...commits.values()];
}

export function countBlame(commits:readonly Pick<BlameCommit,'sha'|'count'>[],origins:ReadonlyMap<string,Origin>): LineCounts {
  const counts = {...zeroOrigins(),uncommitted:0};
  for (const commit of commits) {
    if (/^0+$/.test(commit.sha)) { counts.uncommitted += commit.count; continue; }
    const origin = origins.get(commit.sha);
    if (!origin) throw Error('Commit metadata unavailable for '+commit.sha);
    counts[origin] += commit.count;
  }
  return counts;
}
