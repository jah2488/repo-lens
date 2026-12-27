#!/usr/bin/env node
import { accessSync, constants, existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, relative, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { digest } from './core.mts';
import { inventory, readJson, scopedPaths, sourceDigest, verifyEvidence, writeJson } from './collect.mts';
import { captureCommand, git, readSource, readSourceBytes } from './run.mts';
import { render, runAudit, validateConfig } from './audit.mts';
import { dateBoundary, pilotSamples, selectSamples, summarizeHistory } from './history-core.mts';
import type { HistoryDocument, HistoryPoint, HistorySample } from './history-core.mts';
import type { AuditConfig, CommandSpec, Report, Run, SourceFile } from './model.mts';

export type HistoryConfig = Readonly<{
  name: string; root: string; output: string; workspace: string; ref: string; from?: string; to?: string; stepDays?: number;
  setup: readonly CommandSpec[]; pinRefs?: readonly string[];
  policyFiles?: Readonly<Record<string, readonly string[]>>;
  audit: Omit<AuditConfig, 'name' | 'root' | 'output' | 'review' | 'testInventory' | 'asOf' | 'map' | 'mapBase' | 'state' | 'fixes' | 'tour'>;
}>;
const toolkit = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function planHistory(config: HistoryConfig, pilot = false) {
  if (![config.root, config.output, config.workspace].every(path => typeof path === 'string' && isAbsolute(path)) || !config.name || !config.ref || !Array.isArray(config.setup)) throw new Error('History requires name, ref, absolute root/output/workspace and setup argv');
  if (new Set([config.root, config.output, config.workspace].map(path => resolve(path))).size !== 3) throw new Error('History source, reports and clone directories must be separate');
  validateConfig({ ...config.audit, state: undefined, fixes: undefined, name: config.name, root: config.root, output: config.output });
  const commandIds = [...config.setup.map(command => `setup-${command.id}`), ...config.audit.commands.map(command => command.id)];
  if (new Set(commandIds).size !== commandIds.length) throw new Error('History command IDs must be unique');
  for (const ref of config.pinRefs ?? []) if (!/^refs\/remotes\/[a-zA-Z0-9_./-]+$/.test(ref)) throw new Error(`Invalid pinned historical reference: ${ref}`);
  const tip = git(config.root, 'rev-parse', '--verify', '--end-of-options', `${config.ref}^{commit}`);
  if (git(config.root, 'rev-parse', '--is-shallow-repository') !== 'false') throw new Error('History requires complete Git history; deepen the repository before sampling');
  const to = config.to ?? new Date().toISOString().slice(0, 10);
  const from = config.from ?? new Date(dateBoundary(to) - 84 * 86400000).toISOString().slice(0, 10);
  if (dateBoundary(to) > dateBoundary(new Date().toISOString().slice(0, 10))) throw new Error('History range cannot end in the future');
  const stepDays = config.stepDays ?? 7;
  const commits = git(config.root, 'log', '--first-parent', '--format=%H%x09%cI', tip).split('\n').filter(Boolean).map(line => { const [commit, committedAt] = line.split('\t'); return { commit, committedAt }; });
  const samples = selectSamples(commits, { from, to, stepDays });
  return { tip, from, to, stepDays, samples: pilot ? pilotSamples(samples) : samples };
}

function toolkitIdentity(config: HistoryConfig) {
  const paths = [...globSync('scripts/*.mts', { cwd: toolkit }), 'package-lock.json'].sort();
  const scriptPaths = [...new Set([...config.setup, ...config.audit.commands].flatMap(command => command.argv.slice(1).filter((arg, index) => isAbsolute(arg) && /\.(?:[cm]?[jt]sx?|py|rb|sh|bash|zsh)$/.test(arg) && !['--output', '--out', '--outfile', '--outFile', '-o'].includes(command.argv[index]))))];
  const scriptInputs = scriptPaths.map(path => ({ path, sha256: existsSync(path) ? createHash('sha256').update(readFileSync(path)).digest('hex') : 'unavailable' }));
  const commands = [...new Set([process.execPath, 'git', config.audit.bflog ?? bundled() ?? 'bflog', config.audit.bblame ?? 'bblame', ...config.setup.map(command => command.argv[0]), ...config.audit.commands.map(command => command.argv[0])])];
  const executables = commands.map(command => {
    if (!isAbsolute(command) && /[/\\]/.test(command)) return { command, path: 'repository-relative; bound by commit' };
    const candidates = isAbsolute(command) ? [command] : (process.env.PATH ?? '').split(delimiter).map(directory => resolve(directory, command));
    const found = candidates.find(path => { try { accessSync(path, constants.X_OK); return true; } catch { return false; } });
    if (!found) return { command, path: 'unavailable' };
    const path = realpathSync(found);
    const metadata = [resolve(dirname(path), 'package.json'), resolve(dirname(path), '..', 'package.json')].filter(existsSync).map(path => [path, digest(readFileSync(path, 'utf8'))]);
    return { command, path, sha256: createHash('sha256').update(readFileSync(path)).digest('hex'), metadata };
  });
  return { node: process.versions, platform: process.platform, architecture: process.arch, executables, scriptInputs, sources: paths.map(path => [path, digest(readFileSync(resolve(toolkit, path), 'utf8'))]) };
}

function policyIdentity(config: HistoryConfig, root: string, toolkitHash: string): Record<string, string> {
  return Object.fromEntries(['coverage', 'complexity', 'clones', 'diagnostics', 'churn'].map(family => [family, digest(JSON.stringify([
    toolkitHash, config.pinRefs ?? [],
    (config.policyFiles?.[family] ?? []).map(path => [path, existsSync(resolve(root, path)) ? digest(readSource(root, path)) : 'absent']),
  ]))]));
}

function verifyHistoricalSource(config: AuditConfig, { commit, files, checkout }: Readonly<{ commit: string; files: readonly SourceFile[]; checkout: boolean }>): void {
  const tree = git(config.root, 'ls-tree', '-rz', '--full-tree', commit).split('\0').flatMap(entry => {
    const match = entry.match(/^\d+ blob ([a-f0-9]+)\t([\s\S]+)$/);
    return match ? [{ oid: match[1], path: match[2] }] : [];
  });
  const paths = scopedPaths(config, tree.map(entry => entry.path));
  if (JSON.stringify(paths) !== JSON.stringify(files.map(file => file.path).sort())) throw new Error('Historical source inventory differs from the selected Git tree');
  if (checkout && JSON.stringify(paths) !== JSON.stringify(inventory(config).map(file => file.path))) throw new Error('Historical source inventory changed after capture');
  const entries = tree.filter(entry => paths.includes(entry.path));
  const blobs = git({root:config.root,input:entries.map(entry => entry.oid).join('\n')+'\n',bytes:true},'cat-file','--batch');
  let offset = 0;
  for (const entry of entries) {
    const end = blobs.indexOf(10, offset);
    const [oid, type, size] = blobs.subarray(offset, end).toString().split(' ');
    if (oid !== entry.oid || type !== 'blob' || !/^\d+$/.test(size)) throw new Error('Invalid historical source blob');
    const bytes = blobs.subarray(end + 1, end + 1 + Number(size));
    const file = files.find(file => file.path === entry.path)!;
    if (bytes.length !== Number(size) || file.sha256 !== digest(bytes) || file.source !== bytes.toString('utf8') || (checkout && !readSourceBytes(config.root, entry.path).equals(bytes))) throw new Error(`Historical source differs from selected Git blob: ${entry.path}`);
    offset = end + 1 + Number(size) + 1;
  }
}

function verifiedReport(directory: string, { expectedHash, commit }: Readonly<{ expectedHash: string; commit: string }>, config: AuditConfig): Report {
  const raw = readFileSync(resolve(directory, 'report.json'), 'utf8');
  if (digest(raw) !== expectedHash) throw new Error(`Cached report hash mismatch: ${directory}`);
  const report = JSON.parse(raw) as Report;
  if (report.commit !== commit || sourceDigest(report.files) !== report.sourceDigest) throw new Error(`Cached source identity mismatch: ${directory}`);
  verifyHistoricalSource(config, { commit, files: report.files, checkout: false });
  verifyEvidence(report.runs, directory);
  return report;
}

function emptyReport(config: HistoryConfig): Report {
  return { schemaVersion: 1, name: config.name, root: config.root, generatedAt: new Date().toISOString(), commit: 'unavailable', branch: config.ref, dirty: '', sourceDigest: '', scope: config.audit.scope, limitations: ['No historical snapshot produced a report. Inspect History gaps.'], files: [], tests: [], samples: [], sampleSeed: config.audit.sampleSeed, runs: [], clones: [], tools: [], churnSince: '', review: null };
}

export function renderHistory(document: HistoryDocument, output: string): void {
  const last = document.points.flatMap(point => point.snapshot ? [point.snapshot] : []).at(-1);
  const config = readJson<HistoryConfig>(resolve(output, 'history-config.json'));
  const report = last ? readJson<Report>(resolve(last.reportDirectory, 'report.json')) : emptyReport(config);
  render(report, output, { history: document, reportDirectory: last?.reportDirectory });
}

export async function runHistory(config: HistoryConfig, options: Readonly<{ pilot?: boolean; refresh?: boolean }> = {}): Promise<HistoryDocument> {
  const plan = planHistory(config, options.pilot);
  if (existsSync(resolve(config.output, 'index.html')) && !existsSync(resolve(config.output, 'history.json'))) throw new Error('History output already contains an unrelated report; choose a new directory');
  mkdirSync(config.output, { recursive: true }); mkdirSync(config.workspace, { recursive: true });
  mkdirSync(resolve(config.output, 'runs'), { recursive: true }); mkdirSync(resolve(config.output, 'cache'), { recursive: true });
  const lock = resolve(config.output, '.history.lock');
  writeFileSync(lock, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }), { flag: 'wx' });
  try {
    const toolchain = toolkitIdentity(config);
    const toolkitHash = digest(JSON.stringify(toolchain));
    const recipe = digest(JSON.stringify([config.root, config.audit, config.setup, config.pinRefs ?? [], config.policyFiles ?? {}, toolkitHash]));
    writeJson(resolve(config.output, 'history-config.json'), config);
    writeJson(resolve(config.output, 'plan.json'), plan);
    writeJson(resolve(config.output, 'toolchain.json'), toolchain);
    const points: HistoryPoint[] = [];
    const document = (): HistoryDocument => ({ schemaVersion: 1, name: config.name, repository: config.root, ref: config.ref, tip: plan.tip, from: plan.from, to: plan.to, stepDays: plan.stepDays, pilot: !!options.pilot, generatedAt: new Date().toISOString(), recipe, points: [...points] });
    const save = () => { writeJson(resolve(config.output, 'history.next.json'), document()); renameSync(resolve(config.output, 'history.next.json'), resolve(config.output, 'history.json')); renderHistory(document(), config.output); };
    for (const sample of plan.samples) {
      if (!sample.commit) { points.push({ sample, snapshot: null, reason: 'No commit existed on the selected first-parent history at this boundary.' }); save(); continue; }
      const key = digest(JSON.stringify([recipe, sample.commit])).slice(0, 24);
      const cacheFile = resolve(config.output, 'cache', `${key}.json`);
      if (!options.refresh && existsSync(cacheFile)) {
        const cache = readJson<{ id: string; reportSha256: string; configSha256: string; snapshotSha256: string; toolchainSha256: string; elapsedMs: number; policies: Record<string, string> }>(cacheFile);
        if (!new RegExp(`^${key}-[a-zA-Z0-9]+$`).test(cache.id)) throw new Error('Invalid cache location');
        const directory = resolve(config.output, 'runs', cache.id);
        for (const [path, hash] of [['config.json', cache.configSha256], ['snapshot.json', cache.snapshotSha256], ['toolchain.json', cache.toolchainSha256]]) if (digest(readFileSync(resolve(directory, path), 'utf8')) !== hash) throw new Error(`Cached ${path} hash mismatch: ${directory}`);
        const report = verifiedReport(directory, { expectedHash: cache.reportSha256, commit: sample.commit }, { ...config.audit, name: config.name, root: config.root, output: directory });
        points.push({ sample, reason: '', snapshot: summarizeHistory(report, readJson<AuditConfig>(resolve(directory, 'config.json')), { ...cache, committedAt: sample.committedAt!, sampledAt: sample.sampledAt, reportDirectory: directory, reportHref: `runs/${cache.id}/index.html` }) });
        render(report, directory, { historyHref: '../../index.html#history' });
        process.stdout.write(`${sample.commit.slice(0, 10)}: cached evidence verified\n`); save(); continue;
      }
      const directory = mkdtempSync(resolve(config.output, 'runs', `${key}-`));
      const id = directory.split('/').at(-1)!;
      writeJson(resolve(directory, 'toolchain.json'), toolchain);
      const root = resolve(config.workspace, id);
      const start = Date.now();
      try {
        process.stdout.write(`${sample.commit.slice(0, 10)}: reconstructing ${sample.committedAt}\n`);
        git(config.root, '-c', 'core.hooksPath=/dev/null', 'clone', '--shared', '--no-checkout', '--', config.root, root);
        git(root, '-c', 'core.hooksPath=/dev/null', 'checkout', '--detach', sample.commit);
        for (const ref of config.pinRefs ?? []) git(root, 'update-ref', ref, sample.commit);
        const policies = policyIdentity(config, root, toolkitHash);
        const setup: Run[] = [];
        let blocked: string | undefined;
        for (const spec of config.setup) {
          const run = await captureCommand({ ...spec, id: `setup-${spec.id}` }, root, directory, blocked);
          setup.push(run); writeJson(resolve(directory, 'setup.json'), setup);
          if (run.status !== 'passed') blocked = `Setup prerequisite ${run.id} ${run.status}. See ${run.log}.`;
        }
        if (git(root, 'rev-parse', 'HEAD') !== sample.commit) throw new Error('Setup changed the selected historical revision');
        if (git(root, 'status', '--porcelain', '--untracked-files=no')) throw new Error('Setup modified tracked source; this is not the selected historical snapshot');
        // History runs without agent review, so an untyped map, tour or ledger path in the JSON must not reach a historical checkout; a ledger there would also record observations out of order.
        const audit: AuditConfig = { ...config.audit, review: undefined, testInventory: undefined, map: undefined, mapBase: undefined, state: undefined, fixes: undefined, tour: undefined, name: config.name, root, output: directory, asOf: sample.committedAt!, limitations: [...config.audit.limitations, `Reconstructed today from ${sample.commit}; not an archived historical CI result.`, ...(config.pinRefs?.length ? [`Historical refs pinned to this commit: ${config.pinRefs.join(', ')}. These are snapshot checks, not PR-against-base checks.`] : []), ...(blocked ? [blocked] : [])] };
        verifyHistoricalSource(audit, { commit: sample.commit, files: inventory(audit), checkout: true });
        const report = await runAudit(audit, setup, blocked);
        if (report.commit !== sample.commit || git(root, 'rev-parse', 'HEAD') !== sample.commit) throw new Error('Audit commands changed the selected historical revision');
        if (git(root, 'status', '--porcelain', '--untracked-files=no')) throw new Error('Audit commands modified tracked source; historical measurement rejected');
        verifyHistoricalSource(audit, { commit: sample.commit, files: report.files, checkout: true });
        render(report, directory, { historyHref: '../../index.html#history' });
        const receipt = { id, reportSha256: digest(readFileSync(resolve(directory, 'report.json'), 'utf8')), configSha256: digest(readFileSync(resolve(directory, 'config.json'), 'utf8')), snapshotSha256: digest(readFileSync(resolve(directory, 'snapshot.json'), 'utf8')), toolchainSha256: digest(readFileSync(resolve(directory, 'toolchain.json'), 'utf8')), elapsedMs: Date.now() - start, policies };
        writeJson(cacheFile, receipt);
        points.push({ sample, reason: '', snapshot: summarizeHistory(report, audit, { ...receipt, committedAt: sample.committedAt!, sampledAt: sample.sampledAt, reportDirectory: directory, reportHref: `runs/${id}/index.html` }) });
      } catch (error) {
        const reason = String(error);
        writeFileSync(resolve(directory, 'blocked.txt'), reason);
        points.push({ sample, snapshot: null, reason, attempt: relative(config.output, directory) });
        process.stderr.write(`${sample.commit.slice(0, 10)}: blocked: ${reason}\n`);
      }
      save();
    }
    save(); return document();
  } finally { unlinkSync(lock); }
}

async function main(): Promise<void> {
  const [mode, path, ...flags] = process.argv.slice(2);
  if (mode === '--help') {
    console.log('Repo Lens historical audits\n\nplan CONFIG.json [--pilot]          Read-only sample selection\nrun CONFIG.json [--pilot] [--refresh]  Reconstruct snapshots and verify cached evidence\nrender HISTORY.json                Rebuild presentation only\n\nDefault range: twelve weeks, weekly cadence. --pilot selects oldest/middle/newest available samples.\n--refresh preserves prior attempts and captures new evidence. Partial application runs remain explicit in the report.\nInspect report/log hashes and snapshot identities before using trends. See references/history.md for prerequisites and configuration.');
    return;
  }
  if (!path || !['plan', 'run', 'render'].includes(mode) || flags.some(flag => !['--pilot', '--refresh'].includes(flag))) throw new Error('Usage: node scripts/history.mts plan|run CONFIG.json [--pilot] [--refresh] | render HISTORY.json');
  if (mode === 'render') { renderHistory(readJson(resolve(path)), dirname(resolve(path))); return; }
  const config = readJson<HistoryConfig>(resolve(path));
  if (mode === 'plan') console.log(JSON.stringify(planHistory(config, flags.includes('--pilot')), null, 2));
  else { await runHistory(config, { pilot: flags.includes('--pilot'), refresh: flags.includes('--refresh') }); console.log(`History: ${resolve(config.output, 'index.html')}`); }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) await main();
import {bundled} from './bundled.mts';
