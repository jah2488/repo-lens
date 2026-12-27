import type { Mutation, Report } from './model.mts';

export function mutationCount(value:Mutation | null | undefined) {
  if (!value) return null;
  const total = value.killed + value.survived + value.timeout + value.noCoverage;
  return total ? {killed:value.killed,total} : null;
}

export type MeasurementState = 'measured' | 'partial' | 'unmeasured';
type CountEvidence = Readonly<{ value: number | null; state: MeasurementState }>;

function measuredCount(count: number, path: string, { tools, contributors }: Readonly<{ tools: Report['tools']; contributors: readonly string[] }>): CountEvidence {
  const applicable = tools.filter(tool => tool.paths === undefined || tool.paths.includes(path) || tool.skippedPaths?.includes(path) || contributors.includes(tool.name));
  const complete = applicable.length > 0 && contributors.every(name => applicable.some(tool => tool.name === name)) && applicable.every(tool => tool.paths?.includes(path) && ['passed', 'measured'].includes(tool.status));
  return { value: complete || count > 0 ? count : null, state: complete ? 'measured' : count > 0 || applicable.some(tool => !['unmeasured', 'not applicable'].includes(tool.status)) ? 'partial' : 'unmeasured' };
}

export function fileCountEvidence(report: Report, path: string) {
  const clones = report.duplicates?.filter(g=>g.locations.some(l=>l.path===path)).length ?? report.clones.filter(pair => pair.first.path === path || pair.second.path === path).length;
  const flay = report.ruby?.flay.filter(item => item.locations.some(loc => loc.path === path)).length ?? 0;
  const duplicateTools = report.tools.filter(tool => tool.family === 'duplication');
  const producer = report.duplicates ? 'bflog-code' : 'jscpd';
  const cloneProducers = clones ? [producer] : [], flayProducers = flay ? ['Flay'] : [];
  const diagnostics = (report.staticFindings ?? []).filter(item => item.locations.some(loc => loc.path === path));
  return {
    clones: measuredCount(clones, path, { tools: duplicateTools.filter(tool => tool.name === producer), contributors: cloneProducers }),
    flay: measuredCount(flay, path, { tools: duplicateTools.filter(tool => tool.name === 'Flay'), contributors: flayProducers }),
    duplication: measuredCount(clones + flay, path, { tools: duplicateTools, contributors: [...cloneProducers, ...flayProducers] }),
    diagnostics: measuredCount(diagnostics.length, path, { tools: report.tools.filter(tool => tool.family === 'static'), contributors: diagnostics.map(item => item.runId ?? 'unknown producer') }),
  };
}
