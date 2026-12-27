#!/usr/bin/env node
import { closeSync, constants, existsSync, lstatSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reports, architectureCommands } from './bflog.mts';
import { bflogList, collectAudit, inventory, readJson, snapshot, verifyEvidence, writeJson } from './collect.mts';
import { evaluateGate, gateExitCode, gateMarkdown, markdownText, validateGate } from './gate-core.mts';
import { recordReads } from './reads.mts';
import { validateProvenance } from './provenance-core.mts';
import { confirmConvention } from './conventions.mts';
import { syntaxIndex } from './syntax.mts';
import { digest, embedJson } from './core.mts';
import { captureCommand, validateRuns } from './run.mts';
import { buildFileIndex, type FileInsight } from './insights.mts';
import { saveAuditState } from './audits.mts';
import { renderViews } from './map.mts';
import { evidenceForFinding } from './tasks.mts';
import type { AuditConfig, Report, Run } from './model.mts';
import type { HistoryDocument } from './history-core.mts';

const toolkit = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const reserved = ['bflog-code', ...reports.map(r=>r.run), ...architectureCommands.map(key=>'bflog-'+key)];
const sections = {
  architecture:'Architecture',
  overview:'Overview',tour:'Tour',changes:'Changes',map:'Map',understanding:'Understanding',files:'Files',
  coverage:'Coverage',samples:'Test samples',hotspots:'Hotspots',principles:'Principles',patterns:'Patterns','dead-code':'Dead code',
  conventions:'Conventions',dependencies:'Dependencies',fixes:'Fixes',evidence:'Run evidence',
} as const;
function sidebar(history:boolean,architecture:boolean) {
  // The label sits in its own span so the client can append a count pill without touching the text.
  const links = (ids:readonly (keyof typeof sections)[]) => ids.filter(id=>architecture || id!=='architecture').map(id => '<a href="#'+id+'"><span>'+sections[id]+'</span></a>').join('');
  if (history) return links(['overview','tour','changes','files','map','architecture','understanding','coverage','samples','hotspots','principles','patterns','conventions','dependencies','dead-code','fixes','evidence']);
  const group = (name:string,ids:readonly (keyof typeof sections)[]) => {
    const heading = 'nav-'+name.toLowerCase();
    return '<div role="group" aria-labelledby="'+heading+'"><h2 id="'+heading+'" class="nav-group eyebrow">'+name+'</h2>'+links(ids)+'</div>';
  };
  return links(['overview'])+group('Read',['tour','changes'])+group('Understand',['map','architecture','understanding','files'])+
    group('Quality',['coverage','samples','hotspots','principles','patterns','dead-code'])+
    group('Consistency',['conventions','dependencies'])+group('Track',['fixes','evidence']);
}

function reportHtml(report: Report, output: string, options: Readonly<{ history?: HistoryDocument; historyHref?: string; reportDirectory?: string; fileIndex?: readonly FileInsight[] }> = {}): string {
  verifyEvidence(report.runs, options.reportDirectory ?? output);
  for (const point of options.history?.points ?? []) if (point.snapshot) validateRuns(point.snapshot.runs);
  if (report.review && report.review.sourceDigest !== report.sourceDigest) throw new Error('Agent review belongs to a different source snapshot');
  for (const finding of [...report.review?.principles ?? [], ...report.review?.patterns ?? []]) evidenceForFinding(finding, report.runs);
  const template = readFileSync(resolve(toolkit, 'assets/report.html'), 'utf8');
  const css = readFileSync(resolve(toolkit, 'assets/report.css'), 'utf8');
  const js = readFileSync(resolve(toolkit, 'assets/report.js'), 'utf8');
  const slots: Readonly<Record<string, () => string>> = {
    SIDEBAR: () => sidebar(Boolean(options.history),!!report.architecture),
    SYNTAX: () => embedJson(syntaxIndex(report.files)), REPORT_CSS: () => css, REPORT_DATA: () => embedJson(report), FILE_INDEX: () => embedJson(options.fileIndex ?? buildFileIndex(report)),
    TASK_ORIGIN: () => embedJson({ staticRuns: [...new Set(report.tools.filter(t=>t.family==='static').map(t=>t.name))], auditScript: fileURLToPath(import.meta.url), reportDirectory: options.reportDirectory ?? resolve(output) }), HISTORY_DATA: () => embedJson(options.history ?? null),
    HISTORY_LINK: () => embedJson(options.historyHref ?? null), MAP_VIEWS: () => embedJson(report.map ? renderViews(report.map.doc) : null), REPORT_JS: () => js,
  };
  // One pass over the template: embedded source that quotes a slot marker is never substituted again.
  const html = template.replace(/\/\* ([A-Z_]+) \*\//g, (marker, name: string) => Object.hasOwn(slots, name) ? slots[name]() : marker);
  return html;
}

export function render(report: Report, output: string, options?: Parameters<typeof reportHtml>[2]): void {
  writeFileSync(resolve(output, 'index.html'), reportHtml(report,output,options));
}

function validateDocsIgnore(globs:AuditConfig['docsIgnore']) {
  if (globs !== undefined && !(Array.isArray(globs) && globs.every(s => typeof s === 'string'))) throw Error('Invalid docsIgnore globs.');
}
export function validateConfig(config: AuditConfig): void {
  validateProvenance(config.provenance);
  validateGate(config.gate);
  validateDocsIgnore(config.docsIgnore);
  if (config.state !== undefined && config.fixes !== undefined) throw new Error('Configure either state or fixes');
  if (!config.root || !config.output || !Array.isArray(config.source) || !Array.isArray(config.tests) || !Array.isArray(config.commands) || !config.sampleSeed || !Number.isFinite(config.churnDays) || config.churnDays < 1) throw new Error('Invalid audit configuration');
  if (config.asOf && !Number.isFinite(Date.parse(config.asOf))) throw new Error('Invalid historical reference time');
  for (const name of ['bflog','bblame'] as const) {
    const program = config[name];
    if (program !== undefined && (typeof program !== 'string' || !program.trim() || program.includes('\0'))) throw new Error('Invalid '+name+' program');
  }
  if (config.staticAnalysis?.some(a=>reserved.includes(a.run))) throw Error('Reserved bflog adapter');
  if (new Set(config.commands.map(c => c.id)).size !== config.commands.length || config.commands.some(c => reserved.includes(c.id))) throw new Error('Command IDs must be unique and cannot use reserved analyzer names');
}

export async function runAudit(config: AuditConfig, initialRuns: readonly Run[] = [], blockedReason?: string): Promise<Report> {
  validateConfig(config);
  validateRuns(initialRuns);
  mkdirSync(config.output, { recursive: true });
    if (existsSync(resolve(config.output, 'snapshot.json'))) throw new Error('Use a new output directory for a fresh run');
    const files = inventory(config);
    if (!files.length) throw new Error('Source scope matched no files');
    writeJson(resolve(config.output, 'snapshot.json'), snapshot(config, files));
    writeJson(resolve(config.output, 'config.json'), config);
    const runs: Run[] = [...initialRuns];
    const execute = async (spec: Parameters<typeof captureCommand>[0], blocked?: string) => {
      process.stdout.write(`${spec.id}: running\n`);
      const captured = await captureCommand(spec, config.root, config.output, blocked);
      const missing = !blocked && reserved.includes(spec.id) && captured.status === 'blocked' && captured.note.endsWith(' ENOENT');
      const run = missing ? {...captured,status:'skipped' as const,note:'bflog is not installed.'} : captured;
      return run;
    };
    const record = (run:Run) => {
      runs.push(run);
      writeJson(resolve(config.output, 'runs.json'), runs);
      process.stdout.write(`${run.id}: ${run.status} (${run.exitCode})\n`);
    };
    for (const command of config.commands) record(await execute(command, blockedReason));
    const checks = reports.filter(r => files.some(f=>r.reads(f.path)));
    if (checks.length) {
      const list = bflogList(config.root,config.output,files);
      if (list) writeFileSync(list.path,list.contents);
      for (const check of checks) record(await execute(bflogCommand(config,check.run,list?.path),blockedReason));
      // Code measurements are independent of the project's setup commands.
      record(await execute(bflogCommand(config,'bflog-code',list?.path)));
      if (files.some(f=>f.role==='source' && /\.(?:[cm]?[jt]s|[jt]sx|rb|rake)$/.test(f.path))) {
        const measurements = await Promise.all(architectureCommands.map(key=>execute(bflogCommand(config,'bflog-'+key,list?.path))));
        measurements.forEach(record);
      }
    }
    if (!existsSync(resolve(config.output, 'runs.json'))) writeJson(resolve(config.output, 'runs.json'), runs);
  const report = writeReport(config, existsSync(resolve(toolkit, 'assets/report.js')));
  process.stdout.write(`Report data: ${resolve(config.output, 'report.json')}\n`);
  return report;
}

function writeReport(config: AuditConfig, html = true): Report {
  const { report, audits, fixes, fileIndex, saveBlame } = collectAudit(config);
  // Keep the nested method lists and link tuples compact without changing the rest of the report.
  const {architecture,...rest} = report;
  const json = JSON.stringify(rest,null,2);
  writeFileSync(resolve(config.output,'report.json'),architecture
    ? json.slice(0,-2)+',\n  "architecture": '+JSON.stringify(architecture)+'\n}\n' : json+'\n');
  if (html) render(report, config.output, { fileIndex });
  saveAuditState(config, report, { audits, fixes });
  saveBlame?.();
  return report;
}

function savedReportNotice(path:string,results:ReturnType<typeof evaluateGate>) {
  if (!existsSync(path)) return '';
  const stale = 'the saved report is out of date; run collect';
  try {
    const saved = readJson<Report>(path);
    validateRuns(saved.runs);
    const verdict = (rows:typeof results) => JSON.stringify(rows.map(r => [r.condition,r.outcome]));
    return verdict(evaluateGate(saved,saved.gate)) === verdict(results) ? '' : '\n'+stale+'\n';
  } catch (error) {
    return '\n'+stale+'\n'+markdownText(String(error))+'\n';
  }
}

function writeGateSummary(output:string,summary:string,results:ReturnType<typeof evaluateGate>) {
  const files = [['gate.md',summary],['gate.json',JSON.stringify(results,null,2)+'\n']] as const;
  for (const [name] of files) if (lstatSync(resolve(output,name),{throwIfNoEntry:false})?.isSymbolicLink())
    throw Error('Refusing symlink at '+name);
  for (const [name,body] of files) {
    const fd = openSync(resolve(output,name),constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW);
    try { writeFileSync(fd,body); } finally { closeSync(fd); }
  }
}

function checkReport(config:AuditConfig) {
  if (!existsSync(resolve(config.output,'snapshot.json'))) throw Error('Missing snapshot. Use run first, then collect authored evidence.');
  const {report} = collectAudit(config,{saveChurnLog:false});
  const results = evaluateGate(report,config.gate);
  const summary = gateMarkdown(report,results)+savedReportNotice(resolve(config.output,'report.json'),results);
  writeGateSummary(config.output,summary,results);
  process.stdout.write(summary);
  return gateExitCode(results);
}

async function main(): Promise<void> {
  const [mode, path, id, flag, by, ...rest] = process.argv.slice(2);
  if (!path || !['serve', 'run', 'check', 'collect', 'render', 'confirm', 'record-reads'].includes(mode)) throw new Error('Usage: node scripts/audit.mts run|collect|check CONFIG.json | serve CONFIG.json [PORT] | render REPORT.json | confirm CONFIG.json RULE_ID --by "NAME" | record-reads CONFIG.json RECEIPTS.json --by "NAME"');
  if (mode === 'render') { render(readJson<Report>(resolve(path)), dirname(resolve(path))); return; }
  const config = readJson<AuditConfig>(resolve(path));
  validateConfig(config);
  if (mode === 'serve') {
    const {liveServer} = await import('./live.mts');
    const report = readJson<Report>(resolve(config.output,'report.json'));
    const server = liveServer(config,report,reportHtml(report,config.output));
    // Browser drafts are scoped to the port. Reopening the same checkout should restore them.
    const port = id === undefined ? 10000 + parseInt(digest(resolve(config.root)).slice(0,8),16) % 39000 : Number(id);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Choose a port between 1 and 65535.');
    server.on('error', error => {
      console.error(error.message + '. To use a different port: serve CONFIG.json PORT');
      process.exitCode = 1;
    });
    server.listen(port,'127.0.0.1',() => {
      const address = server.address();
      if (address && typeof address === 'object') console.log('http://127.0.0.1:'+address.port+'/');
    });
    return;
  }
  if (mode === 'check') { process.exitCode = checkReport(config); return; }
  if (mode === 'record-reads' || mode === 'confirm') {
    const argument = mode === 'confirm' ? 'RULE_ID' : 'RECEIPTS.json';
    if (!id || flag !== '--by' || !by?.trim() || rest.length) throw Error('Usage: '+mode+' CONFIG.json '+argument+' --by "NAME"');
    const files = inventory(config);
    if (mode === 'confirm') confirmConvention(config,{files},{id,by});
    else recordReads(config,files,{value:readJson(resolve(id)),reader:by.trim()});
    return;
  }
  if (mode === 'run') await runAudit(config);
  else writeReport(config);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) await main().catch(error => {
  if (process.argv[2] !== 'check') throw error;
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
});
import {bflogCommand} from './bundled.mts';
