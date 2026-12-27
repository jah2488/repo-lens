import { relative, resolve } from 'node:path';
import { sourcePath } from './core.mts';
import type { Location, StaticFinding } from './model.mts';

type Sarif = { runs: { invocations?: {executionSuccessful?:boolean}[]; tool: { driver: { name: string } }; results?: { ruleId?: string; level?: string; message: { text?: string; markdown?: string }; locations?: { physicalLocation?: { artifactLocation: { uri?: string; uriBaseId?: string; index?: number }; region?: { startLine: number; endLine?: number } } }[] }[] }[] };
export function failedSarifInvocation(input:unknown):boolean {
  return (input as Sarif).runs.some(run => run.invocations?.some(i => i.executionSuccessful === false));
}
export function parseStatic(input: unknown, format: 'sarif' | 'unused-exports', root: string, inventory?: ReadonlySet<string>): StaticFinding[] {
  const location = (path: string, line: number, endLine?: number): Location => {
    const decoded = path.startsWith('file:') ? decodeURIComponent(new URL(path).pathname) : decodeURIComponent(path);
    const normalized = relative(root, resolve(root,decoded)).replaceAll('\\','/');
    if (inventory && !inventory.has(normalized)) return {path:normalized,line};
    if (!Number.isInteger(line) || line < 1 || (endLine !== undefined && (!Number.isInteger(endLine) || endLine < line))) throw new Error('Invalid diagnostic line');
    return { path: sourcePath(decoded, root), line, ...(endLine === undefined ? {} : { endLine }) };
  };
  if (format === 'unused-exports') return (input as { findings: { class: string; symbol: string; evidence: string }[] }).findings.map(item => {
    const match = item.evidence.match(/^(.+):(\d+)$/);
    if (!match) throw new Error(`Unrecognized unused-export evidence: ${item.evidence}`);
    return { tool: 'Repository dead-code check', rule: item.class, severity: 'warning', message: `${item.class}: ${item.symbol}`, locations: [location(match[1], Number(match[2]))] };
  });
  return (input as Sarif).runs.flatMap(run => (run.results ?? []).map(item => ({
    tool: run.tool.driver.name, rule: item.ruleId ?? 'unspecified', severity: item.level ?? 'warning', message: item.message.text ?? item.message.markdown ?? '',
    locations: (item.locations ?? []).flatMap(item => {
      if (!item.physicalLocation) return [];
      const { artifactLocation, region } = item.physicalLocation;
      if (artifactLocation.uriBaseId !== undefined || artifactLocation.index !== undefined) throw new Error('SARIF base-relative or indexed artifacts require explicit resolved URIs before import');
      if (!artifactLocation.uri) throw new Error('SARIF artifact URI is missing');
      return [location(artifactLocation.uri, region?.startLine ?? 1, region?.endLine)];
    }),
  })));
}
