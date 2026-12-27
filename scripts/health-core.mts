import type { FileInsight, Signal } from './insights.mts';
import type { Count, Finding, FunctionMetric, RecordedFinding, Resolution, SourceFile, TrendPoint } from './model.mts';
import type { ReviewState } from './workspace.mts';
import type { EditGroup, FilePair } from './model.mts';

// Count matching pairs from groups of paths that share a commit history. Only expand the requested rows.
export function frequentPairs(groups: readonly EditGroup[], filter: string, limit: number) {
  const query = filter.toLowerCase();
  const matches = groups.map(group => group.paths.filter(path => path.toLowerCase().includes(query)));
  const byCommit = new Map<number, number[]>();
  groups.forEach((group, index) => {
    for (const commit of group.commits) {
      const indexes = byCommit.get(commit) ?? [];
      indexes.push(index);
      byCommit.set(commit, indexes);
    }
  });
  type Block = { left: number; right: number; count: number };
  const blocks: Block[] = [];
  const trim = () => {
    blocks.sort((a, b) => b.count - a.count || a.left - b.left || a.right - b.right);
    blocks.splice(limit);
  };
  let total = 0;
  const combinations = (n: number) => n * (n - 1) / 2;
  for (const [left, matching] of matches.entries()) {
    if (!matching.length) continue;
    const counts = new Map<number, number>();
    for (const commit of groups[left].commits) for (const right of byCommit.get(commit)!) {
      if (right >= left || !matches[right].length) counts.set(right, (counts.get(right) ?? 0) + 1);
    }
    for (const [right, count] of counts) {
      if (count < 2) continue;
      const a = groups[left].paths.length, b = groups[right].paths.length;
      const unmatched = a - matching.length;
      const size = left === right ? combinations(a) - combinations(unmatched) : a * b - unmatched * (b - matches[right].length);
      if (!size) continue;
      total += size;
      blocks.push({ left, right, count });
      if (blocks.length >= 2 * limit) trim();
    }
  }
  trim();
  const pairs: FilePair[] = [];
  for (const { left, right, count } of blocks) {
    for (const first of groups[left].paths) {
      const others = first.toLowerCase().includes(query) ? groups[right].paths : matches[right];
      for (const second of others) {
        if (left === right && first >= second) continue;
        pairs.push(first < second ? { first, second, commits: count } : { first: second, second: first, commits: count });
        if (pairs.length === limit) return { pairs, total };
      }
    }
  }
  return { pairs, total };
}

// 'unranked' is a file the audit never ranks by design (test, support, referenced); 'none' is a source file with no reading yet.
export type Health = 'act' | 'watch' | 'good' | 'none' | 'unranked';
export type HealthTally = Readonly<Record<Health, number>>;
export type DirectoryNode = Readonly<{ name: string; path: string; files: readonly FileInsight[]; dirs: readonly DirectoryNode[]; tally: HealthTally }>;

export const healthWords: Readonly<Record<Health, string>> = { act: '◆ Investigate', watch: '▲ Watch', good: '● Good', none: '○ Unmeasured', unranked: '○ Not ranked' };

export function fileHealth(row: FileInsight): Health {
  return row.role !== 'source' ? 'unranked' : row.shortlisted ? 'act' : row.highFamilies.length ? 'watch' : row.signals.length ? 'good' : 'none';
}

// Every source file carries an agent-findings count, so without a review that count is a placeholder, not a reading.
// Dropping it here keeps one rule for the state, the High in text and the rank evidence.
export function withReview(rows: readonly FileInsight[], reviewed: boolean): FileInsight[] {
  return reviewed ? [...rows] : rows.map(row => ({ ...row, signals: row.signals.filter(signal => signal.key !== 'findings') }));
}

export function signalHealth(row: FileInsight, key: string): Health {
  const signal = row.signals.find(item => item.key === key);
  return !signal ? 'none' : signal.high ? (row.shortlisted ? 'act' : 'watch') : 'good';
}

export function tally(rows: readonly FileInsight[]): HealthTally {
  const counts = { act: 0, watch: 0, good: 0, none: 0, unranked: 0 };
  rows.forEach(row => { counts[fileHealth(row)] += 1; });
  return counts;
}

export function explainSignal(signal: Signal): { head: string; body: string } {
  const value = Number.isInteger(signal.value) ? String(signal.value) : signal.value.toFixed(1);
  return {
    head: `${signal.label}: ${value}`,
    body: `Rank ${signal.rank} of ${signal.population} measured files. High means rank ${Math.ceil(signal.population / 10)} or better with a value above zero` + (signal.high ? ', and this file qualifies.' : '.'),
  };
}

const byName = (a: { name: string }, b: { name: string }) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0;

function directory(name: string, path: string, rows: readonly FileInsight[]): DirectoryNode {
  const rest = (row: FileInsight) => row.path.slice(path ? path.length + 1 : 0);
  const files = rows.filter(row => !rest(row).includes('/'));
  const nested = rows.filter(row => rest(row).includes('/'));
  const dirs = [...new Set(nested.map(row => rest(row).split('/')[0]))]
    .map(child => directory(child, path ? `${path}/${child}` : child, nested.filter(row => rest(row).startsWith(`${child}/`)))).toSorted(byName);
  const [only] = dirs;
  return !files.length && dirs.length === 1 && path
    ? { ...only, name: `${name}/${only.name}` }
    : { name, path, files, dirs, tally: tally(rows) };
}

export function directoryTree(rows: readonly FileInsight[]): DirectoryNode {
  return directory('', '', rows);
}

// A tree of more than 150 files opens only its top-level folders, so the first screen stays readable.
export function foldedFolders(rows: readonly FileInsight[]): ReadonlySet<string> {
  const below = (node: DirectoryNode, depth: number): string[] => node.dirs.flatMap(dir => [...depth > 0 ? [dir.path] : [], ...below(dir, depth + 1)]);
  return new Set(rows.length > 150 ? below(directoryTree(rows), 0) : []);
}

const healthRank: Readonly<Record<Health, number>> = { act: 4, watch: 3, good: 2, none: 1, unranked: 0 };

export function worstFirst(rows: readonly FileInsight[]): FileInsight[] {
  return rows.toSorted((a, b) => healthRank[fileHealth(b)] - healthRank[fileHealth(a)] || (b.cyclomatic ?? 0) - (a.cyclomatic ?? 0) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

export type FileSortKey = 'path' | 'complexity' | 'coverage' | 'changes' | 'findings' | 'status';
const sortValue = (row: FileInsight, key: FileSortKey): string | number => ({
  path: row.path, complexity: row.cyclomatic ?? -1, coverage: row.coverage ?? -1, changes: row.commits ?? -1,
  findings: row.findings, status: healthRank[fileHealth(row)] * 1000 + (row.cyclomatic ?? 0),
})[key];
// A missing reading sorts below every real one, so descending order ends with the Unmeasured files.
export function sortFiles(rows: readonly FileInsight[], key: FileSortKey, descending: boolean): FileInsight[] {
  const direction = descending ? -1 : 1;
  return rows.toSorted((a, b) => {
    const x = sortValue(a, key), y = sortValue(b, key);
    return (x < y ? -1 : x > y ? 1 : 0) * direction || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  });
}

// Scaled to the busiest week so every line shows shape, not volume; two weeks is the least that draws a line.
export function sparkPoints(weekly: readonly number[] | null | undefined, width = 64, height = 20): string | null {
  if (!weekly || weekly.length < 2) return null;
  const top = Math.max(...weekly, 1);
  const step = (width - 4) / (weekly.length - 1);
  return weekly.map((value, i) => `${(2 + i * step).toFixed(1)},${(height - 2 - value / top * (height - 5)).toFixed(1)}`).join(' ');
}

export function meterWidth(value: number | null, max: number, floor = 3): number | null {
  return value === null ? null : Math.max(floor, Math.round(max > 0 ? value / max * 100 : 0));
}

export function rankTicks(rows: readonly FileInsight[]): { left: string; high: boolean }[] {
  const measured = rows.filter(row => row.cyclomatic !== null);
  const max = Math.max(...measured.map(row => row.cyclomatic!), 1);
  return measured.map(row => ({ left: (row.cyclomatic! / max * 99).toFixed(1), high: row.signals.some(signal => signal.key === 'cyclomatic' && signal.high) }));
}

const filesUnder = (node: DirectoryNode): FileInsight[] => [...node.files, ...node.dirs.flatMap(filesUnder)];
const readings = (rows: readonly FileInsight[], read: (row: FileInsight) => number | null) => rows.flatMap(row => { const value = read(row); return value === null ? [] : [value]; });
const total = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);
export function directoryRollup(node: DirectoryNode): { files: number; peak: number | null; commits: number | null; coverage: number | null } {
  const rows = filesUnder(node);
  const complexity = readings(rows, row => row.cyclomatic), commits = readings(rows, row => row.commits), covered = readings(rows, row => row.coverage);
  return { files: rows.length, peak: complexity.length ? Math.max(...complexity) : null, commits: commits.length ? total(commits) : null,
    coverage: covered.length ? Math.round(total(covered) / covered.length) : null };
}

export const windowDays = (since: string, until: string): number => Math.floor((Date.parse(until) - Date.parse(since)) / 86_400_000);
// The churn window ends where the history read ended, so a report opened later still names the days it measured.
export const changesDays = (report: Readonly<{ churnSince: string; churnEnd?: string; asOf?: string; generatedAt: string }>): number =>
  windowDays(report.churnSince, report.churnEnd ?? report.asOf ?? report.generatedAt);

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function auditedLabel(iso: string): string {
  const at = new Date(iso), two = (n: number) => String(n).padStart(2, '0');
  return `Audited ${at.getUTCDate()} ${months[at.getUTCMonth()]} ${at.getUTCFullYear()}, ${two(at.getUTCHours())}:${two(at.getUTCMinutes())} UTC`;
}

const words = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
const spell = (n: number) => n < words.length ? words[n] : String(n);
// `ranked` counts the source files with at least one reading; with none, "no files need attention" would clear files nobody measured.
export function headline({ act, open, ranked }: Readonly<{ act: number; open: number | null; ranked: number }>): string {
  const files = ranked === 0 ? 'The audit ranked no files' : act === 0 ? 'No files need attention' : `${spell(act)} ${act === 1 ? 'file needs' : 'files need'} attention`;
  const findings = open === null ? '' : open === 0 ? 'no findings are open' : `${spell(open).toLowerCase()} ${open === 1 ? 'finding is' : 'findings are'} open`;
  return findings ? `${files}, ${findings}` : files;
}
export const hotspotsHeadline = (act: number): string => act === 0 ? 'No file is on the shortlist' : `${spell(act)} ${act === 1 ? 'file carries' : 'files carry'} most of the risk`;

// The one coverage-share calculation: a count with no lines has no share, never 0%.
export const countShare = (value: Count | null | undefined): number | null => value && value.total > 0 ? 100 * value.covered / value.total : null;
const percent = countShare;
export const sumCounts = (counts: readonly Count[]): Count => counts.reduce((sum, count) => ({ covered: sum.covered + count.covered, total: sum.total + count.total }), { covered: 0, total: 0 });
// The repo's current reading comes from its source files, so it holds even when the report carries no audit history.
export function repoCoverage(files: readonly Pick<SourceFile, 'role' | 'coverage'>[], metric: 'lines' | 'branches' | 'functions' = 'lines'): Count & Readonly<{ share: number | null }> {
  const total = sumCounts(files.flatMap(file => file.role === 'source' && file.coverage?.metrics[metric] ? [file.coverage.metrics[metric]] : []));
  return { ...total, share: countShare(total) };
}

export const noHistoryNote = 'This report carries no earlier audits, so there is nothing to compare. A fresh audit adds the history.';

// The repo total has no target, so colour shows direction against the nearest earlier audit that has a reading.
export function coverageDirection(points: readonly TrendPoint[] | undefined): { health: Health; word: string; delta: number | null } {
  if (!points) return { health: 'none', word: '○ No history', delta: null };
  const now = points.length ? percent(points.at(-1)!.coverage) : null;
  if (now === null) return { health: 'none', word: healthWords.none, delta: null };
  const before = points.slice(0, -1).map(point => percent(point.coverage)).findLast(value => value !== null);
  if (before === undefined || before === null) return { health: 'none', word: points.length === 1 ? '○ First audit' : '○ No earlier reading', delta: null };
  const delta = Math.round((now - before) * 10) / 10;
  return delta > 0 ? { health: 'good', word: '● Rising', delta } : delta < 0 ? { health: 'act', word: '◆ Falling', delta } : { health: 'none', word: '○ Flat', delta };
}

// The files carry the current reading, so the trend's last point takes it. Direction, headline and chart then describe one audit.
export const withCurrentCoverage = (points: readonly TrendPoint[] | undefined, current: Count): readonly TrendPoint[] | undefined =>
  points?.map((point, i) => i === points.length - 1 ? { ...point, coverage: current.total > 0 ? { covered: current.covered, total: current.total } : null } : point);

// One run of points per stretch of audits with a reading: an audit with none breaks the line instead of being bridged.
export function trendLine(values: readonly (number | null)[], width: number, height: number): readonly string[] | null {
  const usable = values.filter((value): value is number => value !== null);
  if (usable.length < 2) return null;
  const low = Math.min(...usable), range = Math.max(...usable) - low, step = (width - 4) / (values.length - 1);
  const place = (value: number, i: number) => `${(2 + i * step).toFixed(1)},${(range === 0 ? height / 2 : height - 5 - (value - low) / range * (height - 10)).toFixed(1)}`;
  return values.reduce<string[][]>((runs, value, i) => value === null ? [...runs, []] : [...runs.slice(0, -1), [...runs.at(-1) ?? [], place(value, i)]], [[]]).filter(run => run.length).map(run => run.join(' '));
}

export type FindingBar = Readonly<{ x: number; y: number; width: number; height: number; total: number | null }>;
export function findingBars(points: readonly TrendPoint[], width: number, height: number): readonly FindingBar[] | null {
  const totals = points.map(point => point.findings ? point.findings.high + point.findings.medium + point.findings.low : null);
  if (totals.filter(value => value !== null).length < 2) return null;
  const top = Math.max(...totals.map(value => value ?? 0), 1), slot = (width - 8) / totals.length, bar = Math.min(16, slot * 0.7), room = height - 8;
  return totals.map((value, i) => {
    const h = value === null ? 0 : value === 0 ? 2 : Math.round(value / top * room);
    return { x: 4 + i * slot + (slot - bar) / 2, y: height - 2 - h, width: bar, height: h, total: value };
  });
}

const unmeasured = (measure: string) => ({ head: `${measure}: unmeasured`, body: 'No reading was recorded. It is never counted as zero.' });
const signalOf = (row: FileInsight, key: string) => row.signals.find(item => item.key === key);
const unranked = 'Only source files are ranked.';
export function complexityExplain(row: FileInsight): { head: string; body: string } {
  if (row.cyclomatic === null) return unmeasured('Complexity');
  const signal = signalOf(row, 'cyclomatic');
  const extra = [row.bflog == null ? "" : `bflog peak ${row.bflog.toFixed(1)}.`, row.cognitive === null ? '' : `Cognitive peak ${row.cognitive}.`, row.flog === null ? '' : `Flog TS peak ${row.flog.toFixed(1)}.`].filter(Boolean);
  return { head: `Complexity: ${row.cyclomatic}`, body: [signal ? explainSignal(signal).body : unranked, ...extra].join(' ') };
}
export function changesExplain(row: FileInsight, days: number): { head: string; body: string } {
  if (row.commits === null) return unmeasured('Changes');
  const signal = signalOf(row, 'commits');
  return { head: `${row.commits} ${row.commits === 1 ? 'commit' : 'commits'} in ${days} days`, body: signal ? explainSignal(signal).body : unranked };
}
export function coverageExplain(row: FileInsight): { head: string; body: string } {
  if (row.coverage === null) return unmeasured('Coverage');
  const signal = signalOf(row, 'missed');
  const never = Math.round(100 - row.coverage);
  const sentence = row.missed === 0 || row.coverage >= 100 ? 'Every counted line ran under test.' : never === 0 ? 'Under 1% of lines never ran under test.' : `${never}% of lines never ran under test.`;
  return { head: `Coverage: ${Math.round(row.coverage)}%`, body: [sentence, signal ? explainSignal(signal).body : ''].filter(Boolean).join(' ') };
}

// One explainer for any ranked number, so a value never prints without its rank and what high means. A file the key never ranked says so.
export function readingExplain(row: FileInsight, key: string, measure: string): { head: string; body: string } {
  const signal = signalOf(row, key);
  return signal ? explainSignal(signal) : { head: measure, body: row.role !== 'source' ? unranked : 'This file has no ranked reading for this signal, so it cannot be high. It is never counted as zero.' };
}

export const highIn = (row: FileInsight): string => row.role !== 'source' ? 'not ranked' : row.highFamilies.length ? row.highFamilies.join(', ') : row.signals.length ? 'none' : 'not measured';

export function fileWhy(row: FileInsight): string {
  if (row.role !== 'source') return 'Not ranked. Test and support files are shown for reference.';
  return row.shortlisted ?`On the shortlist. High in: ${highIn(row)}.` : row.highFamilies.length ? `High in: ${highIn(row)}.` : row.cyclomatic === null ? 'No complexity reading for this file.' : 'Nothing ranks high.';
}

type NavPill =Readonly<{ count: number; health: Health }>;
type NavReport = Readonly<{ act: number; principles: readonly Readonly<{ severity: string }>[] | null; fixes: readonly Readonly<{ withdrawn?: string; history: readonly Readonly<{ state: string }>[] }>[] | null }>;
export function navPills(report: NavReport): Readonly<{ hotspots?: NavPill; principles?: NavPill; fixes?: NavPill }> {
  const held = report.fixes?.filter(fix => !fix.withdrawn && fix.history.at(-1)?.state === 'met').length ?? 0;
  return {
    ...report.act ? { hotspots: { count: report.act, health: 'act' as const } } : {},
    ...report.principles?.length ? { principles: { count: report.principles.length, health: report.principles.some(item => item.severity === 'high') ? 'act' as const : 'watch' as const } } : {},
    ...held ? { fixes: { count: held, health: 'good' as const } } : {},
  };
}

// The headline and the pill both compare the current reading with the previous one, so they cannot disagree.
// An audit with no reading says so; an older audit's number never stands in for the current one.
export function coverageHeadline(now: number | null, points: readonly TrendPoint[] | undefined): string {
  if (now === null) return points?.some(point => percent(point.coverage) !== null) ? 'The latest audit has no coverage reading' : 'No coverage reading is on record';
  const { delta } = coverageDirection(points), at = `${now.toFixed(1)}%`;
  if (delta === null) return points ? `Coverage is ${at}, the only reading on record` : `Coverage is ${at}, with no audit history`;
  return delta === 0 ? `Coverage held at ${at} since the previous reading` : `Coverage ${delta > 0 ? 'rose' : 'fell'} ${Math.abs(delta)} points since the previous reading`;
}

const round1 = (value: number) => Math.round(value * 10) / 10;
const signed = (value: number) => `${value > 0 ? '+' : ''}${round1(value)}`;

export type PlotFrame = Readonly<{ width: number; height: number; left: number; right: number; top: number; base: number; labelX: number; labelY: number }>;
const coverageFrame: PlotFrame = { width: 960, height: 300, left: 60, right: 900, top: 40, base: 260, labelX: 50, labelY: 282 };
const findingsFrame: PlotFrame = { width: 400, height: 176, left: 30, right: 390, top: 20, base: 140, labelX: 22, labelY: 160 };

export type CoveragePlot = Readonly<{
  frame: PlotFrame;
  grid: readonly Readonly<{ y: number; label: string; base: boolean }>[];
  runs: readonly Readonly<{ line: string; area: string }>[];
  segments: readonly Readonly<{ x1: number; y1: number; x2: number; y2: number; health: Health }>[];
  marks: readonly Readonly<{ kind: 'first' | 'dip' | 'gain' | 'last' | 'prior'; x: number; y: number; value: number; note: string | null }>[];
  xLabels: readonly Readonly<{ x: number; text: string; latest: boolean }>[];
}>;

// Audits with no reading break the line.
export function coveragePlot(points: readonly TrendPoint[]): CoveragePlot | null {
  const values = points.map(point => percent(point.coverage));
  const measured = values.flatMap(value => value ?? []);
  if (measured.length < 2) return null;
  const hi = Math.min(100, (Math.floor(Math.max(...measured) / 10) + 1) * 10), lo = Math.max(0, Math.floor(Math.min(...measured) / 10) * 10 - 10);
  const step = hi - lo > 40 ? 20 : 10, n = points.length;
  const { left, right, top, base } = coverageFrame;
  const x = (i: number) => round1(left + i * (right - left) / (n - 1)), y = (value: number) => round1(base - (value - lo) / (hi - lo) * (base - top));
  const at = (i: number) => `${x(i)},${y(values[i]!)}`;
  const grid = [...Array.from({ length: Math.floor((hi - lo - 1) / step) + 1 }, (_, k) => hi - k * step).map(value => ({ y: y(value), label: `${value}%`, base: false })), { y: base, label: `${lo}%`, base: true }];
  const indexes = values.flatMap((value, i) => value === null ? [] : [i]);
  const runs = indexes.reduce<number[][]>((groups, i) => i - 1 === groups.at(-1)?.at(-1) ? [...groups.slice(0, -1), [...groups.at(-1)!, i]] : [...groups, [i]], [])
    .map(group => ({ line: group.map(at).join(' '), area: group.length < 2 ? '' : `${group.map(at).join(' ')} ${x(group.at(-1)!)},${base} ${x(group[0])},${base}` }));
  const moves = indexes.flatMap(i => values[i - 1] == null ? [] : [{ i, delta: values[i]! - values[i - 1]! }]);
  const segments = moves.map(({ i, delta }) => ({ x1: x(i - 1), y1: y(values[i - 1]!), x2: x(i), y2: y(values[i]!), health: (delta >= 0.05 ? 'good' : delta <= -0.05 ? 'act' : 'none') as Health }));
  // A move under 0.05 points prints as 0.0, so it is flat rather than a gain or a dip.
  const dips = moves.filter(move => move.delta <= -0.05), gains = moves.filter(move => move.delta >= 0.05);
  const biggest = (list: typeof moves, sign: 1 | -1) => list.reduce<(typeof moves)[number] | null>((best, move) => !best || sign * move.delta > sign * best.delta ? move : best, null);
  // The last point carries its own value label, so a move that ends there is not annotated twice.
  const dip = biggest(dips, -1), gain = biggest(gains, 1), inside = (move: (typeof moves)[number] | null) => move && move.i !== indexes.at(-1) ? move : null;
  const mark = (kind: CoveragePlot['marks'][number]['kind'], i: number, note: string | null) => ({ kind, x: x(i), y: y(values[i]!), value: values[i]!, note });
  const marks = [
    mark('first', indexes[0], null),
    ...inside(dip) ? [mark('dip', dip!.i, `◆ ${dips.length === 1 ? 'Only dip' : 'Largest dip'}, ${signed(dip!.delta)}`)] : [],
    ...inside(gain) ? [mark('gain', gain!.i, `● Largest gain, ${signed(gain!.delta)}`)] : [],
    mark(indexes.at(-1) === n - 1 ? 'last' : 'prior', indexes.at(-1)!, null),
  ].toSorted((a, b) => a.x - b.x);
  const labelEvery = Math.max(1, Math.ceil(n / 6));
  const xLabels = points.flatMap((_, i) => i === n - 1 ? [{ x: x(i), text: 'Latest', latest: values[i] !== null }] : (n - 1 - i) % labelEvery === 0 ? [{ x: x(i), text: `${n - 1 - i} back`, latest: false }] : []);
  return { frame: coverageFrame, grid, runs, segments, marks, xLabels };
}

const clock = (iso: string) => iso.slice(11, 16);
const dayLabel = (iso: string) => `${Number(iso.slice(8, 10))} ${months[Number(iso.slice(5, 7)) - 1]}`;
export type FindingsPlot = Readonly<{
  frame: PlotFrame;
  ticks: readonly Readonly<{ y: number; label: string }>[];
  bars: readonly Readonly<{ x: number; y: number; width: number; height: number; cx: number; tone: Health; total: number | null; label: string; latest: boolean; noteY: number }>[];
}>;

// An audit sharing its day with another is labelled by time, otherwise by date.
export function findingsPlot(points: readonly TrendPoint[]): FindingsPlot | null {
  const totals = points.map(point => point.findings ? point.findings.high + point.findings.medium + point.findings.low : null);
  if (points.length < 2 || totals.every(total => total === null)) return null;
  const { left, right, base } = findingsFrame, room = base - findingsFrame.top;
  const top = Math.max(...totals.map(total => total ?? 0), 1), slot = (right - left) / points.length, width = Math.min(56, Math.round(slot * 0.6));
  const days = points.map(point => point.generatedAt.slice(0, 10));
  const tickValues = top <= 4 ? Array.from({ length: top + 1 }, (_, i) => i) : [0, Math.ceil(top / 2), top];
  const tone = (point: TrendPoint, total: number | null): Health => total === null ? 'none' : total === 0 ? 'good' : point.findings!.high ? 'act' : point.findings!.medium ? 'watch' : 'none';
  return {
    frame: findingsFrame,
    ticks: tickValues.map(value => ({ y: round1(base - value / top * room), label: String(value) })),
    bars: points.map((point, i) => {
      const total = totals[i], height = total === null ? 0 : total === 0 ? 3 : Math.round(total / top * room), cx = round1(left + slot * (i + 0.5));
      return { x: round1(cx - width / 2), y: base - height, width, height, cx, tone: tone(point, total), total, label: days.filter(day => day === days[i]).length > 1 ? clock(point.generatedAt) : dayLabel(point.generatedAt), latest: i === points.length - 1, noteY: base - (total === 0 ? 12 : 8) };
    }),
  };
}

export const typeShares = (types: readonly string[]): readonly Readonly<{ type: string; count: number; share: number }>[] =>
  [...new Set(types)].map(type => ({ type, count: types.filter(item => item === type).length, share: 100 * types.filter(item => item === type).length / types.length }))
    .toSorted((a, b) => b.count - a.count || (a.type < b.type ? -1 : 1));

export function complexityRank(rows: readonly FileInsight[], row: FileInsight): { rank: number; of: number; next: number | null } | null {
  if (row.cyclomatic === null) return null;
  const others = rows.flatMap(other => other !== row && other.cyclomatic !== null ? [other.cyclomatic] : []);
  const next = others.filter(value => value <= row.cyclomatic!).reduce<number | null>((best, value) => best === null || value > best ? value : best, null);
  return { rank: others.filter(value => value > row.cyclomatic!).length + 1, of: others.length + 1, next };
}

export function scoreParts(functions: readonly FunctionMetric[]): { name: string; parts: readonly Readonly<{ label: string; value: number; width: number }>[] } | null {
  const unit = functions.some(fn=>fn.flog) ? 'flog' : 'bflog';
  if (unit==='flog' && functions.some(fn=>fn.bflog)) return null;
  const scored = functions.filter(fn=>fn[unit]).toSorted((a,b)=>b[unit]!.score-a[unit]!.score)[0];
  if (!scored) return null;
  const { assignments, branches, calls } = scored[unit]!;
  const parts = [['Branches', branches], ['Calls', calls], ['Assignments', assignments]] as const;
  const top = Math.max(...parts.map(([, value]) => value), 1);
  return { name: scored.name, parts: parts.toSorted((a, b) => b[1] - a[1]).map(([label, value]) => ({ label, value, width: Math.round(value / top * 100) })) };
}

export type QueueKind = 'unreviewed-hotspots' | 'changed-uncovered' | 'recurring';
export const queueLabels: Readonly<Record<QueueKind, string>> = { 'unreviewed-hotspots': 'High in a check, unreviewed or stale', 'changed-uncovered': 'Changed with missed lines', recurring: 'Recurring concerns' };
export function inQueue({ kind, row, reviewState, patternPaths }: Readonly<{ kind: QueueKind; row: FileInsight; reviewState: ReviewState; patternPaths: ReadonlySet<string> }>): boolean {
  return kind === 'unreviewed-hotspots' ? row.highFamilies.length > 0 && ['unreviewed', 'stale'].includes(reviewState)
    : kind === 'changed-uncovered' ? (row.commits ?? 0) > 0 && (row.missed ?? 0) > 0
    : patternPaths.has(row.path);
}

export type ResolvedFinding = RecordedFinding & Readonly<{ note: string }>;
type Declared = Readonly<{
  review?: Readonly<{ resolved?: readonly Pick<Resolution, 'fingerprint' | 'note'>[] }> | null;
  changes?: Readonly<{ findings: Readonly<{ resolved: readonly Pick<Resolution, 'fingerprint' | 'note'>[] }> | null }> | null;
}>;
// A finding that left the audit counts as Resolved only when a resolution names it; absence alone proves nothing.
export function splitCleared(cleared: readonly RecordedFinding[], declared: Declared): Readonly<{ resolved: readonly ResolvedFinding[]; unreported: readonly RecordedFinding[] }> {
  const notes = new Map<string, string>();
  [...declared.review?.resolved ?? [], ...declared.changes?.findings?.resolved ?? []].forEach(({ fingerprint, note }) => { if (!notes.has(fingerprint)) notes.set(fingerprint, note); });
  return {
    resolved: cleared.flatMap(item => notes.has(item.fingerprint) ? [{ ...item, note: notes.get(item.fingerprint)! }] : []),
    unreported: cleared.filter(item => !notes.has(item.fingerprint)),
  };
}

export const scopeLabels: Readonly<Record<string, string>> = { all: 'All files', source: 'Source', test: 'Tests', support: 'Support', referenced: 'Referenced' };
const familyOrder = ['complexity', 'change', 'coverage', 'duplication', 'static', 'review'];
export const inScope = (row: FileInsight, scope: string): boolean => scope === 'all' || row.role === scope;
export const highInFamily = (row: FileInsight, family: string): boolean => family === 'all' || row.highFamilies.includes(family);
// Only families some file was actually ranked on, so the Signal filter never offers an empty choice.
export const signalFamilies = (rows: readonly FileInsight[]): readonly string[] => familyOrder.filter(family => rows.some(row => row.signals.some(signal => signal.family === family)));

export type FileCriteria = Readonly<{
  query: string; state: string; scope: string; family: string; review: string;
  queued: ReadonlySet<string> | null; reviewOf: (path: string) => string;
}>;
// A file stays only when every clause holds. A null queue means no queue is on; an empty one keeps nothing.
export const filterFiles = (rows: readonly FileInsight[], c: FileCriteria): FileInsight[] => rows.filter(row =>
  row.path.toLowerCase().includes(c.query.toLowerCase()) && (c.state === 'all' || fileHealth(row) === c.state) && (!c.queued || c.queued.has(row.path))
  && (c.review === 'all' || c.reviewOf(row.path) === c.review) && inScope(row, c.scope) && highInFamily(row, c.family));

// The line a "next uncovered" press lands on: the first miss after the cursor, wrapping to the first. Undefined when there is none.
export function nextMiss(misses: readonly number[], after: number): number | undefined {
  const ordered = misses.toSorted((a, b) => a - b);
  return ordered.find(line => line > after) ?? ordered[0];
}

// While any clause narrows the list, a folder toggle would hide rows the filter chose to show, so the tree ignores it.
export const isFiltering = (c: FileCriteria): boolean => c.query !== '' || [c.state, c.scope, c.family, c.review].some(value => value !== 'all') || c.queued !== null;

export type Severity = Finding['severity'];
export const severityRank: Readonly<Record<Severity, number>> = { high: 3, medium: 2, low: 1 };
export const countBySeverity = (items: readonly Readonly<{ severity: Severity }>[]): Readonly<Record<Severity, number>> =>
  ({ high: items.filter(item => item.severity === 'high').length, medium: items.filter(item => item.severity === 'medium').length, low: items.filter(item => item.severity === 'low').length });

export function findingsHeadline(open: Readonly<Record<'high' | 'medium' | 'low', number>>): string {
  const n = open.high + open.medium + open.low;
  if (n === 0) return 'No findings are open';
  const lead = `${spell(n)} ${n === 1 ? 'finding is' : 'findings are'} open`;
  const plain = (['high', 'medium', 'low'] as const).find(severity => open[severity] === n);
  if (plain) return `${lead}, ${n === 1 ? '' : n === 2 ? 'both ' : 'all '}${plain}`;
  return open.high ? `${lead}, ${spell(open.high).toLowerCase()} high` : `${lead}, ${spell(open.medium).toLowerCase()} medium`;
}

export const dateLabel = (iso: string): string => `${dayLabel(iso)} ${iso.slice(0, 4)}`;
