import type { Report, SourceFile } from './model.mts';

export type ReviewDraft = Readonly<{ start: number; end: number; rules: string; outcome: 'no-findings' | 'findings'; notes: string }>;
export type ReviewRecord = ReviewDraft & Readonly<{ path: string; sha256: string; sourceDigest: string; commit: string; recordedAt: string }>;
export type Workspace = Readonly<{ version: 1; root: string; records: readonly ReviewRecord[] }>;
type FileIdentity = Pick<SourceFile, 'path' | 'sha256' | 'source'>;
export type ReviewState = 'unreviewed' | 'stale' | 'partial' | 'reviewed' | 'findings';
export const reviewLabels: Record<ReviewState, string> = { unreviewed: 'Unreviewed', stale: 'Stale review', partial: 'Partially reviewed', reviewed: 'Reviewed, no findings in scope', findings: 'Findings noted' };

export type ViewState = { controls: Record<string, string>; sort?: { column: number; descending: boolean }; scroll: number; table?: { top: number; left: number }; queue?: string[] };
export function parseViews(value: unknown): Record<string, ViewState> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([, state]) => state && typeof state === 'object' && state.controls && typeof state.controls === 'object' && !Array.isArray(state.controls) && Object.values(state.controls).every(value => typeof value === 'string') && Number.isFinite(state.scroll) && state.scroll >= 0 && (!state.table || Number.isFinite(state.table.top) && state.table.top >= 0 && Number.isFinite(state.table.left) && state.table.left >= 0) && (!state.sort || Number.isInteger(state.sort.column) && state.sort.column >= 0 && typeof state.sort.descending === 'boolean') && (!state.queue || Array.isArray(state.queue) && state.queue.every((path: unknown) => typeof path === 'string'))));
}

export function parseWorkspace(value: unknown, root: string): Workspace {
  const workspace = value as Workspace;
  if (!workspace || workspace.version !== 1 || workspace.root !== root || !Array.isArray(workspace.records)) throw new Error('Review workspace must belong to this repository and use version 1.');
  const records = workspace.records.map((record): ReviewRecord => {
    if (!record || !['path', 'sha256', 'sourceDigest', 'commit', 'recordedAt', 'rules', 'notes'].every(key => typeof record[key as keyof ReviewRecord] === 'string' && String(record[key as keyof ReviewRecord]).trim()) || !Number.isFinite(Date.parse(record.recordedAt)) || !Number.isSafeInteger(record.start) || !Number.isSafeInteger(record.end) || record.start < 1 || record.end < record.start || !['no-findings', 'findings'].includes(record.outcome)) throw new Error('Invalid review record: source identity, range, rules, outcome, notes and timestamp are required.');
    return { path: record.path, sha256: record.sha256, sourceDigest: record.sourceDigest, commit: record.commit, recordedAt: record.recordedAt, start: record.start, end: record.end, rules: record.rules, outcome: record.outcome, notes: record.notes };
  });
  return { version: 1, root, records };
}

export function receiptKey(r:Pick<ReviewRecord,'path' | 'sha256' | 'start' | 'end' | 'recordedAt'>):string {
  return JSON.stringify([r.path,r.sha256,r.start,r.end,r.recordedAt]);
}

export type ReviewEntry = Readonly<{ report: Pick<Report, 'root' | 'commit' | 'sourceDigest'>; file: FileIdentity; draft: ReviewDraft; recordedAt: string }>;

export function recordReview(workspace: Workspace, entry: ReviewEntry): Workspace {
  const { report, file, draft, recordedAt } = entry;
  if (draft.end > file.source.split('\n').length) throw new Error('Review range exceeds the captured source.');
  return parseWorkspace({ ...workspace, records: [...workspace.records, { ...draft, path: file.path, sha256: file.sha256, sourceDigest: report.sourceDigest, commit: report.commit, recordedAt }] }, report.root);
}

export function reviewState(file: FileIdentity, records: readonly ReviewRecord[]): ReviewState {
  const matching = records.filter(record => record.path === file.path);
  const current = matching.filter(record => record.sha256 === file.sha256 && record.end <= file.source.split('\n').length);
  if (!current.length) return matching.length ? 'stale' : 'unreviewed';
  if (current.some(record => record.outcome === 'findings')) return 'findings';
  // Separate ranges may inspect different rules; their union cannot establish a whole-file review.
  return current.some(record => record.start === 1 && record.end === file.source.split('\n').length) ? 'reviewed' : 'partial';
}
