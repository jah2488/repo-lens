import type { Convention, GateConfig, Report } from './model.mts';

type Condition = keyof GateConfig;
export type GateResult = Readonly<{ condition: Condition; outcome: 'pass' | 'fail' | 'skipped'; reason: string; items: readonly string[] }>;
type Signal = Readonly<{ kind: 'item' | 'gap' | 'measured'; text: string }>;
const item = (text:string):Signal => ({kind:'item',text});
const gap = (text:string):Signal => ({kind:'gap',text});
const noPrevious = 'No previous audit to compare with.';
type GateCondition<K extends Condition> = Readonly<{
  valid:(value:unknown) => boolean;
  read:(report:Report,value:NonNullable<GateConfig[K]>) => readonly Signal[];
}>;
type Conditions = { readonly [K in Condition]: GateCondition<K> };

function fixSignals(report:Report, ids?:readonly string[]):readonly Signal[] {
  if (!report.fixes) return [gap('No fix ledger in this audit.')];
  const ledger = new Map(report.fixes.fixes.map(f => [f.id,f]));
  const signals = (ids ?? [...ledger.keys()]).flatMap((id):Signal[] => {
    const fix = ledger.get(id);
    if (!fix) return [gap(id+' is not in the ledger.')];
    if (fix.withdrawn) return [];
    const state = fix.history.find(h => h.sourceDigest === report.sourceDigest)?.state;
    if (!state || state === 'unmeasured') return [gap(id+' is unmeasured in this audit.')];
    return state === 'regressed' || (ids && state === 'open') ? [item(id+' ('+state+')')] : [{kind:'measured',text:id}];
  });
  return !ids && !signals.length ? [gap('No live fix was measured in this audit.')] : signals;
}

function findingSignals(report:Report, level:NonNullable<GateConfig['newFindings']>) {
  if (!report.changes) return [gap(noPrevious)];
  if (!report.review) return [gap('No review in this audit.')];
  if (!report.changes.findings) return [gap('No comparable review in the previous audit.')];
  const severity = {high:3,medium:2,low:1};
  return report.changes.findings.fresh.filter(f => severity[f.severity] >= severity[level]).map(f => item(f.id+' '+f.title));
}

function conventionSignal(report:Report,rule:Convention,mode:'any'|'rise'):readonly Signal[] {
  const reading = report.conventions?.results.find(r => r.id === rule.id);
  if (!reading?.deviants) return [gap(rule.id+' is unmeasured.')];
  const now = reading.deviants.length;
  const incomplete = [gap(rule.id+' has unscanned files.')];
  if (mode === 'any') {
    if (now) return [item(rule.id+' ('+now+' deviants)')];
    return reading.unscanned.length ? incomplete : [];
  }
  const prior = report.changes?.conventions?.shared.find(r => r.id === rule.id);
  if (prior?.then == null) return [gap(rule.id+' has no measured previous count.')];
  if (now > prior.then) return [item(rule.id+' ('+prior.then+' to '+now+' deviants)')];
  return reading.unscanned.length || prior.thenUnscanned ? incomplete : [];
}
function conventionSignals(report:Report,mode:'any'|'rise') {
  const rules = report.conventions?.rules.filter(r => r.status === 'confirmed' && !r.retired);
  if (!rules?.length) return [gap('No confirmed conventions.')];
  if (mode === 'rise' && !report.changes) return [gap(noPrevious)];
  if (mode === 'rise' && !report.changes?.conventions) return [gap('Previous convention counts are unmeasured.')];
  return rules.flatMap(r => conventionSignal(report,r,mode));
}

function upkeepPaths(report:Report,key:'orphans'|'unresolvedDocClaims') {
  if (key === 'orphans') return report.orphans?.candidates.map(c => c.path);
  return report.docs?.claims.filter(c => !c.resolves).map(c => c.doc+':'+c.line+' '+c.text);
}

function upkeepSignals(report:Report,key:'orphans'|'unresolvedDocClaims',mode:'rise'|'any') {
  const paths = upkeepPaths(report,key);
  const label = key === 'orphans' ? 'orphan candidate' : 'unresolved documentation claim';
  if (!paths) return [gap('The current '+label+' count is unmeasured.')];
  if (key === 'unresolvedDocClaims' && !report.docs?.claims.length) return [gap('No documentation claims were checked.')];
  if (mode === 'any') return paths.map(item);
  if (!report.changes) return [gap(noPrevious)];
  const counts = report.changes.upkeep;
  if (counts?.then[key] == null) return [gap('The previous '+label+' count is unmeasured.')];
  if (counts.now[key] == null) return [gap('The current '+label+' count is unmeasured.')];
  if (counts.now[key] <= counts.then[key]) return [];
  return [item(counts.then[key]+' to '+counts.now[key]),...(key === 'orphans' ? counts.paths?.added ?? paths : paths).map(item)];
}

function unimported(report:Report) {
  if (!report.dependencies) return [gap('Dependencies are unmeasured.')];
  if (!report.changes) return [gap(noPrevious)];
  if (!report.changes.dependencies) return [gap('Dependency changes are unmeasured.')];
  return report.changes.dependencies.added.flatMap(({name,ecosystem}) => {
    const dep = report.dependencies!.direct.find(d => d.name === name && d.ecosystem === ecosystem);
    if (!dep) return [gap(name+' has no current measurement.')];
    if (dep.group !== 'runtime') return [];
    if (!dep.imported) return [gap(name+' has unmeasured imports.')];
    return dep.imported.source === 0 ? [item(name)] : [];
  });
}
function undeclared(report:Report) {
  if (!report.dependencies) return [gap('Dependencies are unmeasured.')];
  const found = report.dependencies.undeclared.map(d => item(d.specifier+' ('+d.example.path+':'+d.example.line+')'));
  return report.dependencies.importsComplete ? found : [...found,gap('The import scan is incomplete.')];
}
function diagnosticSignals(report:Report,selectors:NonNullable<GateConfig['diagnostics']>) {
  return selectors.flatMap(({run,rule}) => {
    const adapters = report.tools.filter(t => t.family === 'static' && t.name === run);
    const producer = report.runs.find(r => r.id === run);
    const failed = adapters.find(t => t.status === 'failed');
    if (!report.staticFindings || !producer || (!failed && (producer.status !== 'passed' || !adapters.some(t => t.status === 'passed'))))
      return [gap(run+' did not complete static analysis.')];
    const found = report.staticFindings.filter(f => f.runId === run && (!rule || f.rule === rule)).map(f =>
      item(run+' '+f.rule+' ('+(f.locations.map(l => l.path+':'+l.line).join(', ') || 'no location reported')+')'));
    if (failed) return [...found,gap(run+' has a failed static-analysis adapter. '+failed.detail)];
    return adapters.every(t => t.status === 'passed' && !t.incomplete) ? found : [...found,gap(run+' has an incomplete static-analysis adapter.')];
  });
}
export function configuredCommands(report:Pick<Report,'runs'|'commandIds'>) {
  const statuses = new Map(report.runs.map(r => [r.id,r.status]));
  return (report.commandIds ?? [...statuses.keys()]).map(id => ({id,status:statuses.get(id) ?? 'missing' as const}));
}
function commandSignals(report:Report) {
  const commands = configuredCommands(report);
  if (!commands.length) return [gap('No configured commands.')];
  return commands.flatMap(({id,status}) => {
    if (status === 'skipped' || status === 'missing') return [gap(id+' did not run.')];
    return status === 'passed' ? [] : [item(id+' ('+status+')')];
  });
}

const boolean = (v:unknown) => typeof v === 'boolean';
const mode = (v:unknown) => v === 'any' || v === 'rise';
const named = (v:unknown) => typeof v === 'string' && v.trim().length > 0;
const conditions:Conditions = {
  regressedFixes:{valid:boolean,read:r => fixSignals(r)},
  openFixes:{valid:v => Array.isArray(v) && v.every(named),read:fixSignals},
  newFindings:{valid:v => v === 'high' || v === 'medium' || v === 'low',read:findingSignals},
  conventionDeviants:{valid:mode,read:conventionSignals},
  unresolvedDocClaims:{valid:mode,read:(r,m) => upkeepSignals(r,'unresolvedDocClaims',m)},
  orphanCandidates:{valid:v => v === 'rise',read:r => upkeepSignals(r,'orphans','rise')},
  undeclaredImports:{valid:boolean,read:undeclared},
  unimportedDependencies:{valid:boolean,read:unimported},
  diagnostics:{valid:v => Array.isArray(v) && v.every(s => s && named(s.run) && (s.rule === undefined || named(s.rule))),read:diagnosticSignals},
  failedCommands:{valid:boolean,read:commandSignals},
};

export function validateGate(gate:GateConfig|undefined) {
  if (gate === undefined) return;
  if (!gate || typeof gate !== 'object' || Array.isArray(gate)) throw Error('Invalid gate configuration.');
  for (const [key,value] of Object.entries(gate))
    if (!Object.hasOwn(conditions,key) || !conditions[key as Condition].valid(value)) throw Error('Invalid gate condition: '+key);
}
function evaluate<K extends Condition>(condition:K,report:Report,value:GateConfig[K]):readonly GateResult[] {
  if (!value || (Array.isArray(value) && !value.length)) return [];
  const evaluator:GateCondition<K> = conditions[condition];
  const signals = evaluator.read(report,value);
  const texts = (kind:Signal['kind']) => [...new Set(signals.filter(s => s.kind === kind).map(s => s.text))];
  const items = texts('item'), reason = texts('gap').join(' ');
  const skip = !!reason && !(condition === 'regressedFixes' && signals.some(s => s.kind === 'measured'));
  return [{condition,items,outcome:items.length ? 'fail' : skip ? 'skipped' : 'pass',reason:reason || (items.length ? 'Condition triggered.' : 'Condition met.')}];
}
export function evaluateGate(report:Report,gate:GateConfig = {}):readonly GateResult[] {
  validateGate(gate);
  return (Object.keys(conditions) as Condition[]).flatMap(key => evaluate(key,report,gate[key]));
}
export const gateExitCode = (results:readonly GateResult[]):0|1 => results.some(r => r.outcome === 'fail') ? 1 : 0;

// Project-controlled strings in PR comments must stay text on one line.
export const markdownText = (s:string) => s.replace(/[\r\n]+/g,' ').replace(/[&<>@\\`*_\[\]~|#!]/g,c => '&#'+c.charCodeAt(0)+';');
export function gateMarkdown(report:Report,results:readonly GateResult[]) {
  const withOutcome = (outcome:GateResult['outcome']) => results.filter(r => r.outcome === outcome);
  const pass = withOutcome('pass'), fail = withOutcome('fail'), skipped = withOutcome('skipped');
  const lines = ['# Repo Lens gate','',pass.length+' passed, '+fail.length+' failed, '+skipped.length+' skipped'];
  if (!results.length) lines.push('','No gate conditions are configured.');
  for (const r of fail) lines.push('','## '+r.condition,'',...r.items.map(s => '- '+markdownText(s)),...(r.reason === 'Condition triggered.' ? [] : ['',markdownText(r.reason)]));
  if (skipped.length) lines.push('','## Skipped','',...skipped.map(r => '- '+r.condition+': '+markdownText(r.reason)));
  if (pass.length) lines.push('','Passed: '+pass.map(r => r.condition+(r.reason === 'Condition met.' ? '' : ' ('+markdownText(r.reason)+')')).join(', '));
  return [...lines,'','Commit '+markdownText(report.commit)+' · Audited '+markdownText(report.generatedAt),''].join('\n');
}
