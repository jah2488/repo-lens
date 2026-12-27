import { createHash } from 'node:crypto';
import { isAbsolute, relative, resolve } from 'node:path';
import type { Count, CoverageFile, TestExample } from './model.mts';

export { sourceLineCount } from './source-lines.mts';
export const digest = (value: string | Uint8Array): string => createHash('sha256').update(value).digest('hex');
export const count = (hits: readonly number[]): Count => ({ covered: hits.filter(n => n > 0).length, total: hits.length });
export const percent = (value: Count | null): number | null => value && value.total ? 100 * value.covered / value.total : null;

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a JSON object');
  return value as Record<string, unknown>;
}
function hits(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error('Invalid coverage hit count');
  return value;
}
function union(a: Record<string, number>, b: Record<string, number>): Record<string, number> {
  return Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map(k => [k, Math.max(a[k] ?? 0, b[k] ?? 0)]));
}
type Raw = { path: string; lines: Record<string, number>; branches: Record<string, number> | null; functions: Record<string, number> | null };
function normalize(raw: readonly Raw[]): CoverageFile[] {
  const merged = raw.reduce<Record<string, Raw>>((acc, file) => {
    const prior = acc[file.path];
    const mergeOptional = (a: Record<string, number> | null, b: Record<string, number> | null) => a === null && b === null ? null : union(a ?? {}, b ?? {});
    return { ...acc, [file.path]: prior ? { path: file.path, lines: union(prior.lines, file.lines), branches: mergeOptional(prior.branches, file.branches), functions: mergeOptional(prior.functions, file.functions) } : file };
  }, {});
  return Object.values(merged).sort((a, b) => a.path.localeCompare(b.path)).map(file => ({
    path: file.path, lines: file.lines,
    metrics: { lines: count(Object.values(file.lines)), branches: file.branches === null ? null : count(Object.values(file.branches)), functions: file.functions === null ? null : count(Object.values(file.functions)) },
  }));
}

export function parseLcov(input: string): CoverageFile[] {
  const records = input.split('end_of_record').filter(record => /(?:^|\n)SF:/.test(record));
  if (!records.length) throw new Error('No LCOV source records');
  return normalize(records.map(record => {
    const entries = record.trim().split(/\r?\n/);
    const path = entries.find(line => line.startsWith('SF:'))!.slice(3);
    const lines = Object.fromEntries(entries.filter(line => line.startsWith('DA:')).map(line => {
      const [n, hit] = line.slice(3).split(',');
      if (!/^\d+$/.test(n) || Number(n) < 1) throw new Error('Invalid LCOV line');
      return [n, hits(Number(hit))];
    }));
    const branches = entries.some(line => /^BR(?:DA|F|H):/.test(line)) ? Object.fromEntries(entries.filter(line => line.startsWith('BRDA:')).map(line => {
      const [n, block, branch, hit] = line.slice(5).split(',');
      return [`${n}:${block}:${branch}`, hit === '-' ? 0 : hits(Number(hit))];
    })) : null;
    const functionOccurrences: Record<string, number> = {};
    const functions = entries.some(line => /^FN(?:DA|F|H)?:/.test(line)) ? Object.fromEntries(entries.filter(line => line.startsWith('FNDA:')).map(line => {
      const comma = line.indexOf(',');
      const name = line.slice(comma + 1);
      const occurrence = functionOccurrences[name] ?? 0;
      functionOccurrences[name] = occurrence + 1;
      return [`${name}:${occurrence}`, hits(Number(line.slice(5, comma)))];
    })) : null;
    for (const [label, values] of [['LF', lines], ['BRF', branches], ['FNF', functions]] as const) {
      const declared = entries.find(line => line.startsWith(`${label}:`));
      if (declared && Number(declared.split(':')[1]) !== Object.keys(values ?? {}).length) throw new Error(`LCOV ${label} disagrees with detailed records for ${path}`);
    }
    return { path, lines, branches, functions };
  }));
}

export function parseSimplecov(input: unknown): CoverageFile[] {
  const root = object(input);
  const suites = 'coverage' in root ? [root] : Object.values(root).map(object);
  const records = suites.flatMap(suite => Object.entries(object(suite.coverage)).map(([path, value]) => {
    const details = Array.isArray(value) ? { lines: value } : object(value);
    if (!Array.isArray(details.lines)) throw new Error(`Missing SimpleCov lines: ${path}`);
    const lines = Object.fromEntries(details.lines.flatMap((hit, index) => hit === null ? [] : [[String(index + 1), hits(hit)]]));
    const branches = details.branches ? Object.fromEntries(Object.entries(object(details.branches)).flatMap(([parent, value]) => Object.entries(object(value)).map(([branch, hit]) => [`${parent}:${branch}`, hits(hit)]))) : null;
    return { path, lines, branches, functions: null };
  }));
  if (!records.length) throw new Error('No SimpleCov source records');
  return normalize(records);
}

export function parseIstanbul(input: unknown): CoverageFile[] {
  const records = Object.entries(object(input)).map(([key, value]) => {
    const file = object(value);
    const statementMap = object(file.statementMap);
    const lines = Object.entries(object(file.s)).reduce<Record<string, number>>((acc, [id, value]) => {
      const line = Number(object(object(statementMap[id]).start).line);
      if (!Number.isInteger(line) || line < 1) throw new Error('Invalid Istanbul line');
      return { ...acc, [line]: Math.max(acc[line] ?? 0, hits(value)) };
    }, {});
    const branches = Object.fromEntries(Object.entries(object(file.b)).flatMap(([id, values]) => {
      if (!Array.isArray(values)) throw new Error('Invalid Istanbul branches');
      return values.map((value, index) => [`${id}:${index}`, hits(value)]);
    }));
    const functions = Object.fromEntries(Object.entries(object(file.f)).map(([id, value]) => [id, hits(value)]));
    return { path: typeof file.path === 'string' ? file.path : key, lines, branches, functions };
  });
  if (!records.length) throw new Error('No Istanbul source records');
  return normalize(records);
}

export function sampleTests(input: readonly TestExample[], seed: string): TestExample[] {
  if (new Set(input.map(t => t.id)).size !== input.length) throw new Error('Duplicate test inventory IDs');
  return [...new Set(input.map(t => t.type))].sort().flatMap(type => {
    const ranked = input.filter(t => t.type === type).toSorted((a, b) => digest(`${seed}:${a.id}`).localeCompare(digest(`${seed}:${b.id}`)));
    const diverse = ranked.filter((test, index) => ranked.findIndex(other => other.path === test.path) === index);
    return [...diverse, ...ranked.filter(test => !diverse.includes(test))].slice(0, 5);
  });
}

export const excludedSourcePath = (path: string) => path.split('/').some(p => /^(?:\.env(?:\..*)?|credentials(?:\.json)?|id_rsa|id_ed25519|secrets(?:\.json)?|\.git|node_modules)$/.test(p) || p.endsWith('.pem'));

export function sourcePath(input: string, root: string): string {
  const path = relative(resolve(root), isAbsolute(input) ? input : resolve(root, input)).replaceAll('\\', '/');
  if (!path || path.startsWith('../') || isAbsolute(path)) throw new Error(`Path outside source root: ${input}`);
  if (excludedSourcePath(path)) throw new Error(`Excluded source path: ${input}`);
  return path;
}

export function embedJson(input: unknown): string {
  return JSON.stringify(input).replaceAll('<', '\\u003c').replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029');
}
