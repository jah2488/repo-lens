import type { LineCounts, OriginCounts, ReadMeasurement, ReadRecord, Report, SourceFile, Understanding } from './model.mts';
import { sourceLineCount } from './source-lines.mts';

function coveredLines(records:readonly ReadRecord[],end:number) {
  let last = 0, covered = 0;
  for (const range of records.toSorted((a,b) => a.start-b.start)) {
    const stop = Math.min(end,range.end);
    covered += Math.max(0,stop-Math.max(last,range.start-1));
    last = Math.max(last,stop);
  }
  return covered;
}

function reading(file:SourceFile,records:readonly ReadRecord[]):ReadMeasurement {
  const end = sourceLineCount(file.source), current = records.filter(r => r.sha256 === file.sha256);
  // Earlier workspace exports include the empty display row after a final newline.
  const displayEnd = file.source.split('\n').length;
  if (current.some(r => r.end > displayEnd)) throw Error('Recorded read exceeds captured source: '+file.path);
  const whole = current.some(r => r.start === 1 && r.end >= end);
  const state = whole ? 'current' : current.length ? 'partial' : records.length ? 'stale' : 'none';
  const relevant = current.length ? current : records;
  const latest = relevant.reduce<string | null>((date,r) => date === null || Date.parse(r.recordedAt) > Date.parse(date) ? r.recordedAt : date,null);
  return {state,covered:coveredLines(current,end),readers:[...new Set(relevant.map(r => r.reader))].sort(),latest};
}

export function measureReads(files:readonly SourceFile[],records:readonly ReadRecord[]):Readonly<Record<string,ReadMeasurement>> {
  const groups = new Map<string,ReadRecord[]>();
  for (const r of records) {
    const group = groups.get(r.path);
    if (group) group.push(r); else groups.set(r.path,[r]);
  }
  return Object.fromEntries(files.filter(f => f.role === 'source').map(f => [f.path,reading(f,groups.get(f.path) ?? [])]));
}

export function attributedLines(lines:OriginCounts) { return lines.agent+lines.human+lines.unknown; }

function measuredSum(sum:number | null,count:number | undefined) {
  return sum === null || count === undefined ? null : sum+count;
}

export function understandingCounts(report:Pick<Report,'files' | 'provenance' | 'reads'>):Understanding {
  const counts = {current:0,partial:0,stale:0,none:0};
  let agentLines:number | null = report.provenance?.blame === 'off' || !report.provenance ? null : 0;
  let agentLinesRead:number | null = agentLines;
  for (const f of report.files.filter(f => f.role === 'source')) {
    const state = report.reads?.files[f.path]?.state ?? 'none';
    counts[state]++;
    const agent = report.provenance?.files[f.path]?.lines?.agent;
    agentLines = measuredSum(agentLines,agent);
    if (state === 'current') agentLinesRead = measuredSum(agentLinesRead,agent);
  }
  return {...counts,agentLines,agentLinesRead};
}

function shareOf(readings:readonly (OriginCounts | null | undefined)[]) {
  const measured = readings.filter(lines => lines != null);
  const total = measured.reduce((n,lines) => n+attributedLines(lines),0);
  return total ? {agent:measured.reduce((n,lines) => n+lines.agent,0),total,files:measured.length} : null;
}

// Reports from before the recent reading also credited old lines to the commit where history was cut.
export function agentShares({files,provenance}:Pick<Report,'files' | 'provenance'>) {
  if (!provenance?.recentCommits) return null;
  const readings = files.filter(f => f.role === 'source').map(f => provenance.files[f.path]);
  // Under half the files and under a hundred is too thin a sample to stand for a repository.
  const share = (part:(OriginCounts | null | undefined)[]) => {
    const found = shareOf(part);
    return found && found.files < 100 && found.files < readings.length/2 ? null : found;
  };
  return {commits:provenance.recentCommits,sources:readings.length,allTime:share(readings.map(r => r?.lines)),recent:share(readings.map(r => r?.recent))};
}
