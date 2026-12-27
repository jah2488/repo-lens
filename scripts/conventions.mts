import { Script } from 'node:vm';
import { matchesGlob } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { text } from './check-kinds.mts';
import { checkConventionFile, evaluateConventions } from './conventions-core.mts';
import { readState, writeState } from './state.mts';
import type { AuditConfig, ConventionFile, ConventionReport, Detector, ImportInventory, Report } from './model.mts';

const commitment = (d: Detector) => d.kind === 'judged' ? {kind:d.kind} : d;
export function readConventions(config: AuditConfig, report: Pick<Report,'files'>) {
  const state = readState<ConventionFile>(config,report,'conventions.json');
  if (state.working) checkConventionFile(state.working);
  if (state.committed) {
    checkConventionFile(state.committed);
    for (const prior of state.committed.rules.filter(r => r.status === 'confirmed')) {
      const current = state.working?.rules.find(r => r.id === prior.id);
      if (current?.status !== 'confirmed' || prior.concern !== current.concern || prior.statement !== current.statement || !isDeepStrictEqual(commitment(prior.detector),commitment(current.detector)))
        throw Error(`Confirmed convention ${prior.id} changed or was removed. Retire it with a reason and use a new id.`);
    }
  }
  return state;
}
const matchScript = new Script('const regex = new RegExp(pattern); lines.map(file => file.map(line => regex.test(line)))');
function matchLines(pattern: string, lines: readonly (readonly string[])[]): readonly (readonly boolean[])[] | null {
  try { return matchScript.runInNewContext({pattern,lines},{timeout:1000}); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') return null;
    throw error;
  }
}
export function conventionReport(state: ReturnType<typeof readConventions> | null, report: Report, imports: ImportInventory): ConventionReport | null {
  return state?.working ? { path:state.local, committed:!!state.committed, rules:state.working.rules,
    results:evaluateConventions(state.working,{report,imports,matches:matchesGlob,matchLines}) } : null;
}
export function confirmConvention(config: AuditConfig, report: Pick<Report,'files'>, { id, by }: Readonly<{ id: string; by: string }>) {
  const {working,raw} = readConventions(config,report);
  const matches = working?.rules.filter(r => r.id === id) ?? [];
  if (!matches.length) throw Error(`Unknown convention ${id}`);
  if (matches.length !== 1) throw Error(`Duplicate convention ${id}`);
  const rule = matches[0];
  if (rule.retired !== undefined) throw Error(`Convention ${id} is retired`);
  if (rule.status === 'confirmed') throw Error(`Convention ${id} is already confirmed`);
  if (rule.status !== 'proposed' || !text(by)) throw Error('Confirmation requires a proposed rule and an engineer name');
  const confirmed = {...rule,status:'confirmed',confirmedBy:by,confirmedAt:new Date().toISOString()};
  writeState(config,'conventions.json',{value:{rules:working!.rules.map(r => r.id === id ? confirmed : r)},expected:raw});
}
