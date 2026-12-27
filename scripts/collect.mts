import { reports, architectureReadings, bflogScope, codeReadings, type CodeReport } from './bflog.mts';
import { mkdirSync, existsSync, globSync, lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { matchesGlob, resolve } from 'node:path';
import { digest, sourceLineCount, parseIstanbul, parseLcov, parseSimplecov, sampleTests, sourcePath } from './core.mts';
import { extractTests, scopedPaths } from './inventory.mts';
import {measureDependencies} from './deps-core.mts';
import {parseStryker} from './mutation-core.mts';
import { staticImports } from './map-core.mts';
import { orphanCandidates, type PackageManifest } from './orphans-core.mts';
import { documentationClaims } from './docs-core.mts';
import { conventionReport, readConventions } from './conventions.mts';
import { loadMap } from './map.mts';
import { compareAudits } from './delta-core.mts';
import { buildFileIndex } from './insights.mts';
import { auditRecord, auditSeries, auditTrend, comparisonRecord, loadAudits } from './audits.mts';
import { identifyReview } from './fingerprint.mts';
import { cutCommits, git, readSource, readSourceBytes, validateRuns } from './run.mts';
import { historyFormat, parseHistory } from './provenance-core.mts';
import { importProvenance } from './provenance.mts';
import { importReads } from './reads.mts';
import { failedSarifInvocation, parseStatic } from './static.mts';
import { loadFixes, loadTour } from './story.mts';
import { evidenceForFinding } from './tasks.mts';
import type { AuditConfig, AuditRecord, AuthoredFinding, CoverageFile, FunctionMetric, Location, Mutation, Report, Resolution, Review, Run, SourceFile, StaticFinding, TestExample } from './model.mts';

export { scopedPaths } from './inventory.mts';

export const readJson = <T,>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
export const writeJson = (path: string, value: unknown): void => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
export function verifyEvidence(runs: readonly Run[], output: string): void {
  validateRuns(runs);
  for (const run of runs) for (const artifact of [{ path: run.log, sha256: run.logSha256 }, ...run.artifacts]) {
    const raw = readSourceBytes(output, artifact.path);
    if (!artifact.sha256 || digest(raw) !== artifact.sha256) throw new Error(`Evidence hash mismatch: ${artifact.path}`);
  }
}

export function bflogList(root:string, output:string, files:readonly SourceFile[]) {
  let tracked: Set<string>;
  try { tracked = new Set(git({root,raw:true},'ls-files','--cached','-z').split('\0')); }
  catch { tracked = new Set(); }
  const extra = files.filter(f=>!tracked.has(f.path));
  return extra.length ? {path:resolve(output,'bflog-also'),contents:extra.map(f=>f.path+'\0').join('')} : undefined;
}

export function inventory(config: AuditConfig): readonly SourceFile[] {
  let paths: string[];
  try { paths = git(config.root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0'); }
  catch { paths = globSync([...config.source, ...config.tests, ...(config.support ?? [])], { cwd: config.root }); }
  // Git still lists a file that was deleted and not committed.
  return scopedPaths(config, paths).filter(path => lstatSync(resolve(config.root,path),{throwIfNoEntry:false})).map(path => {
    const bytes = readSourceBytes(config.root, path);
    return { path, source:bytes.toString('utf8'), sha256: digest(bytes), role: config.tests.some(glob => matchesGlob(path, glob)) ? 'test' : config.source.some(glob => matchesGlob(path, glob)) ? 'source' : 'support', coverage: null, mutation: null, functions: [], churn: { commits: 0, added: 0, deleted: 0 } };
  });
}

export const sourceDigest = (files: readonly SourceFile[]): string => digest(JSON.stringify(files.map(file => [file.path, file.sha256])));

function configuredArtifact(run: Run | undefined, path: string, root: string) {
  const source = sourcePath(path, root);
  return run?.artifacts.find(artifact => artifact.sourcePath === source);
}

export function parseChurn(input: string): Record<string, NonNullable<SourceFile['churn']>> {
  return parseHistory(input).churn;
}

function checkReviewShape(input: unknown, expectedDigest: string): Review<AuthoredFinding> {
  const review = input as Review<AuthoredFinding>;
  if (!review || review.sourceDigest !== expectedDigest) throw new Error('Agent review belongs to a different source snapshot');
  if (!Array.isArray(review.principles) || !Array.isArray(review.patterns) || !Array.isArray(review.tests) || !Array.isArray(review.checklist) || !Array.isArray(review.limitations) || !review.scope || !review.reviewedAt) throw new Error('Incomplete agent review');
  return review;
}

function validReviewLocation(files: readonly SourceFile[], loc: Location) {
  const file = files.find(f => f.path === loc?.path);
  const end = loc?.endLine === undefined ? loc?.line : loc.endLine;
  return file && Number.isInteger(loc.line) && Number.isInteger(end) && loc.line >= 1 && end >= loc.line && end <= sourceLineCount(file.source);
}

function checkFinding(finding: AuthoredFinding, files: readonly SourceFile[], runs: readonly Run[]) {
  if (!finding.evidence?.length) throw new Error(`Finding ${finding.id} has no source evidence`);
  for (const location of finding.evidence) {
    if (!validReviewLocation(files, location)) throw new Error(`Invalid source evidence: ${location?.path}:${location?.line}`);
  }
  if (![finding.title, finding.principle, finding.observation, finding.consequence, finding.recommendation, finding.counterevidence, finding.verification].every(Boolean) || !['high', 'medium', 'low'].includes(finding.severity)) throw new Error(`Incomplete finding: ${finding.id}`);
  if (typeof finding.principle !== 'string' || !finding.principle.trim()) throw new Error(`Finding ${finding.id} needs a principle`);
  if (finding.guidance) {
    const { rationale,design,preserve,baseline,harness,reject,accept,evidence } = finding.guidance;
    if (![rationale,design,preserve,baseline,harness,reject,accept].every(value => typeof value === 'string' && value.trim()) ||
        !Array.isArray(evidence) || !evidence.length || !evidence.every(loc => validReviewLocation(files,loc)))
      throw Error('Incomplete design or harness guidance: '+finding.id);
  }
  evidenceForFinding(finding, runs);
}

function checkPatternOccurrences(patterns: readonly AuthoredFinding[]) {
  for (const finding of patterns) if (new Set(finding.evidence.map((loc: Location) => `${loc.path}:${loc.line}`)).size < 2) throw new Error(`Recurring pattern ${finding.id} requires two occurrences`);
}

function checkTestReviews(reviews: Review['tests'], tests: readonly TestExample[]) {
  for (const item of reviews) if (!tests.some(test => test.id === item.id) || !['sound', 'concern', 'mixed'].includes(item.verdict) || !item.intent || !item.assertions || !item.isolation || !item.failureSensitivity || !item.recommendation) throw new Error(`Incomplete or unknown test review: ${item.id}`);
}

function checkResolutionEvidence(r: Resolution, files: readonly SourceFile[]) {
  if (typeof r.note !== 'string' || !r.note.trim() || !Array.isArray(r.evidence) || !r.evidence.length || !r.evidence.every(loc => validReviewLocation(files, loc))) throw new Error(`Resolution ${r.fingerprint} needs a note and valid current source evidence`);
}

function checkResolutions(review: Review<AuthoredFinding>, identified: Review, { resolutionBase, files }: Readonly<{ resolutionBase: AuditRecord | null | undefined; files: readonly SourceFile[] }>) {
  if (review.resolved !== undefined && !Array.isArray(review.resolved)) throw new Error('Review resolved must be an array');
  const reported = new Set([...identified.principles, ...identified.patterns].map(f => f.fingerprint));
  const seen = new Set<string>();
  for (const r of review.resolved ?? []) {
    if (!resolutionBase?.findings?.some(f => f.fingerprint === r?.fingerprint)) throw new Error(`Resolution ${r?.fingerprint} has no finding in the comparison audit`);
    if (reported.has(r.fingerprint) || seen.has(r.fingerprint)) throw new Error(`Resolution ${r.fingerprint} is also reported or already resolved`);
    checkResolutionEvidence(r, files);
    seen.add(r.fingerprint);
  }
}

export type ReviewCheck = Readonly<{ expectedDigest: string; files: readonly SourceFile[]; tests: readonly TestExample[]; runs?: readonly Run[]; history?: readonly AuditRecord[] | AuditRecord; resolutionBase?: AuditRecord | null }>;
export function validateReview(input: unknown, { expectedDigest, files, tests, runs = [], history = [], resolutionBase }: ReviewCheck): Review {
  const review = checkReviewShape(input, expectedDigest);
  const findings = [...review.principles, ...review.patterns];
  if (new Set(findings.map(f => f.id)).size !== findings.length) throw new Error('Duplicate finding IDs');
  for (const finding of findings) checkFinding(finding, files, runs);
  checkPatternOccurrences(review.patterns);
  checkTestReviews(review.tests, tests);
  const reviewed = 'sourceDigest' in history ? [history] : history;
  const identified = identifyReview(review, files, reviewed);
  checkResolutions(review, identified, { resolutionBase: resolutionBase === undefined ? reviewed.at(-1) : resolutionBase, files });
  return identified;
}

export type Snapshot = Readonly<{ sourceDigest: string; configDigest: string; commit: string; branch: string; dirty: string; startedAt: string; asOf?: string }>;
export function snapshot(config: AuditConfig, files: readonly SourceFile[]): Snapshot {
  const safeGit = (...args: string[]) => { try { return git(config.root, ...args); } catch { return 'unavailable'; } };
  return { sourceDigest: sourceDigest(files), configDigest: digest(JSON.stringify(config)), commit: safeGit('rev-parse', 'HEAD'), branch: safeGit('branch', '--show-current') || 'detached', dirty: safeGit('status', '--short', '--untracked-files=no'), startedAt: new Date().toISOString(), ...(config.asOf ? { asOf: config.asOf } : {}) };
}

export function collect(config: AuditConfig): Report {
  return collectAudit(config).report;
}

export function verifySnapshotIdentity(config: AuditConfig, files = inventory(config)) {
  const identity = readJson<Snapshot>(resolve(config.output, 'snapshot.json'));
  if (sourceDigest(files) !== identity.sourceDigest) throw new Error('Source changed since measurement; run a fresh audit');
  if (digest(JSON.stringify(config)) !== identity.configDigest) throw new Error('Configuration changed since measurement; run a fresh audit');
  return identity;
}

function verifiedSnapshot(config: AuditConfig) {
  const files = inventory(config), identity = verifySnapshotIdentity(config,files);
  const runs = readJson<Run[]>(resolve(config.output, 'runs.json'));
  verifyEvidence(runs, config.output);
  return { files, identity, runs };
}

function imported<T>(data: T, tools: Report['tools'] = [], limitations: readonly string[] = []) {
  return { data, tools, limitations };
}

function readPackage(root: string) {
  try {
    const pkg: unknown = JSON.parse(readSource(root,'package.json'));
    if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) throw Error('expected a JSON object');
    return imported(pkg as PackageManifest);
  } catch (error) {
    return imported(null,[],[`Package entry points and npm scripts unavailable from package.json: ${String(error)}`]);
  }
}

function importDependencies(config:AuditConfig,files:readonly SourceFile[],skeleton:ReturnType<typeof staticImports>) {
  const root = config.root;
  try {
    const names = ['package.json','package-lock.json','Gemfile.lock','tsconfig.json','pnpm-lock.yaml','yarn.lock'];
    const inputs = Object.fromEntries(names.filter(n => existsSync(resolve(root,n))).map(n =>
      [n,['pnpm-lock.yaml','yarn.lock'].includes(n) ? '' : readSource(root,n)]));
    let nested:boolean;
    try { nested = !!git(root,'ls-files','--cached','--others','--exclude-standard','--',':(glob)**/package.json',':(exclude)package.json'); }
    catch { nested = globSync('*/**/package.json',{cwd:root,exclude:['node_modules','**/node_modules','.git']}).length > 0; }
    const reading = measureDependencies(inputs,{files,inventory:skeleton,nested});
    return imported(reading.data,[],reading.limitations);
  } catch (error) { return imported(null,[],['Dependency measurement unmeasured: '+String(error)]); }
}

function importOrphans(config: AuditConfig, { files, imports, pkg }: Readonly<{ files: readonly SourceFile[]; imports: ReturnType<typeof staticImports>; pkg: PackageManifest | null }>) {
  const paths = [...imports].filter(([,sites]) => sites !== null).map(([path]) => path);
  const data = orphanCandidates(files,imports,{pkg:pkg ?? {},globs:config.entries ?? []});
  const detail = data ? 'Scanned inventory files for static runtime imports.' : 'No source files could be scanned for static runtime imports.';
  return imported(data,[{family:'imports',name:'Static import skeleton',version:'built in',paths,status:data ? 'measured' : 'unmeasured',detail}],data ? [] : [detail]);
}

function makeTargets(source: string): readonly string[] {
  return source.split('\n').flatMap(line => {
    // Recipe lines and variable assignments do not declare targets.
    const match = line.match(/^ *(?!\t)([\w./-]+(?: +[\w./-]+)*) *:(?![=:]*=)/);
    return match ? match[1].split(/ +/) : [];
  });
}

function importDocs(config: AuditConfig, pkg: PackageManifest | null) {
  try {
    const globs = config.docs ?? ['README.md','CLAUDE.md','AGENTS.md','docs/**/*.md'];
    const files = globSync([...globs],{cwd:config.root}).filter(path => !lstatSync(resolve(config.root,path)).isDirectory())
      .sort().map(path => ({path,source:readSource(config.root,path)}));
    if (!files.length) return imported(null,[],['No documentation files matched the configured globs.']);
    const tracked = git(config.root,'ls-files','--cached','-z').split('\0').filter(Boolean);
    const targets = existsSync(resolve(config.root,'Makefile')) ? makeTargets(readSource(config.root,'Makefile')) : null;
    const scripts = pkg && Object.keys(pkg.scripts ?? {});
    return imported(documentationClaims(files,{tracked,scripts,targets,ignore:config.docsIgnore}));
  } catch (error) {
    return imported(null,[],[`Documentation claims unmeasured: ${String(error)}`]);
  }
}

export function importCoverage(config: AuditConfig, runs: readonly Run[]) {
  const spec = config.coverage;
  if (!spec) return imported<CoverageFile[]>([], [], ['Coverage was not configured for this run.']);
  const run = runs.find(run => run.id === spec.run);
  const artifact = configuredArtifact(run, spec.path, config.root);
  if (!artifact) return imported<CoverageFile[]>([], [], ['No fresh coverage artifact with the configured source identity was produced. Coverage is unmeasured; legacy receipts require a fresh run.']);
  const raw = readFileSync(resolve(config.output, artifact.path), 'utf8');
  if (digest(raw) !== artifact.sha256) throw new Error('Coverage evidence hash mismatch');
  const limitations = run?.status === 'passed' ? [] : ['Coverage comes from a failed or incomplete suite. Treat it as partial execution evidence.'];
  try {
    const parsed = spec.format === 'lcov' ? parseLcov(raw) : spec.format === 'istanbul' ? parseIstanbul(JSON.parse(raw)) : parseSimplecov(JSON.parse(raw));
    return imported(parsed.map(file => ({ ...file, path: sourcePath(file.path, config.root) })), [], limitations);
  } catch (error) { return imported<CoverageFile[]>([], [], [`Coverage import failed: ${String(error)}`, ...limitations]); }
}

const mutationParsers = {stryker:parseStryker} satisfies Record<NonNullable<AuditConfig['mutation']>['format'],typeof parseStryker>;
export function importMutation(config:AuditConfig,runs:readonly Run[],files:readonly SourceFile[]) {
  const spec = config.mutation, empty = new Map<string,Mutation | null>();
  if (!spec) return imported(empty,[],['Mutation was not configured for this run.']);
  const run = runs.find(r => r.id === spec.run), artifact = configuredArtifact(run,spec.path,config.root);
  if (!artifact) return imported(empty,[],['No fresh mutation artifact with the configured source identity was produced. Mutation is unmeasured; legacy receipts require a fresh run.']);
  if (run?.status !== 'passed') return imported(empty,[],['Mutation comes from a failed or incomplete suite. Treat it as partial execution evidence.']);
  const raw = readSourceBytes(config.output,artifact.path);
  if (digest(raw) !== artifact.sha256) throw Error('Mutation evidence hash mismatch');
  try {
    const parsed = mutationParsers[spec.format](raw.toString('utf8'),config.root,files);
    return imported(parsed.data,[],parsed.limitations);
  } catch (error) { return imported(empty,[],['Mutation import failed: '+String(error)]); }
}

export function importCode(config:AuditConfig,runs:readonly Run[],files:readonly SourceFile[]) {
  const run = runs.find(r=>r.id==='bflog-code');
  const gap = (detail:string,limit:boolean) => imported({readings:new Map<string,FunctionMetric[]>(),duplicates:[]},
    [{name:'bflog-code',family:'duplication',version:'unknown',status:'unmeasured',paths:[],detail}],limit?[detail]:[]);
  if (!run) return gap('Run a new audit to measure complexity and duplicates.',files.some(f=>reports[0].reads(f.path)));
  if (run.status==='skipped') return gap(run.note,false);
  if (run.status!=='passed') return gap('bflog-code ended with '+(run.exitCode===null?run.status:'exit '+run.exitCode)+'. See '+run.log,true);
  try { return codeReadings(readJson<CodeReport>(resolve(config.output,run.log)),files); }
  catch(error) { return gap('Invalid bflog-code evidence: '+String(error),true); }
}

function staticSummary({format,count,status,scoped}:Readonly<{format:string;count:number;status:Run['status'];scoped:boolean}>) {
  const summary = count || status === 'passed' ? `${count} diagnostics imported from ${format}.` : 'Diagnostic count unmeasured because the run did not pass.';
  return summary+' Raw command and log are in Evidence.'+(scoped ? '' : ' Per-file scan scope was not declared; zero counts remain unmeasured.');
}

export function importStaticAnalysis(config: AuditConfig, runs: readonly Run[], files: readonly SourceFile[]) {
  const inventory = new Set(files.map(f=>f.path));
  const adapters: NonNullable<AuditConfig['staticAnalysis']> = [...config.staticAnalysis ?? [], ...reports.filter(r=>runs.some(run=>run.id===r.run))];
  const readings = adapters.map(adapter => {
    const run = runs.find(run => run.id === adapter.run);
    const check = reports.find(r=>r.run===adapter.run);
    const measurement = { name: adapter.run, format: adapter.format, family: 'static' as const, ...(adapter.scope ? { paths: files.filter(file => adapter.scope!.some(glob => matchesGlob(file.path, glob))).map(file => file.path) } : {}), version: 'repository configuration' };
    if (check) {
      Object.assign(measurement,{paths:files.map(f=>f.path).filter(check.reads),version:'unknown'});
      if (run?.status === 'skipped') return imported<StaticFinding[]>([],[{...measurement,status:'unmeasured',detail:run.note}]);
      if (run?.status !== 'passed') return imported<StaticFinding[]>([],[{...measurement,status:'failed',detail:run ? 'bflog ended with '+(run.exitCode === null ? run.status : 'exit '+run.exitCode)+'. See '+run.log+'.' : 'No run.'}],[adapter.run+' did not pass.']);
    }
    const artifact = adapter.artifact ? configuredArtifact(run, adapter.artifact, config.root)?.path : run?.log;
    if (!artifact) return imported<StaticFinding[]>([], [{ ...measurement, status: 'unmeasured', detail: 'No fresh evidence.' }], [`Static analysis ${adapter.run} has no fresh evidence.`]);
    let failure:string | undefined;
    try {
      const input = readJson(resolve(config.output,artifact));
      if (adapter.format === 'sarif' && failedSarifInvocation(input)) failure = 'Static analysis '+adapter.run+' failed: SARIF reports executionSuccessful=false.';
      const status = failure ? 'failed' : run!.status;
      if (check && failure) throw Error(failure);
      const scope = check && bflogScope(input,check,files);
      const findings = parseStatic(input, adapter.format, config.root,inventory);
      const located = findings.flatMap(item => {
        const locations = item.locations.filter(loc=>inventory.has(loc.path));
        if (item.locations.length && !locations.length) return [];
        for (const loc of locations) if (!validReviewLocation(files,loc)) throw Error(`Invalid analyzer location: ${loc.path}:${loc.line}`);
        return [{...item,runId:adapter.run,format:adapter.format,locations,
          tool:check ? 'bflog' : item.tool, severity:check?.format === 'unused-exports' && item.rule === 'Check by hand' ? 'note' : item.severity}];
      });
      const dropped = findings.length - located.length;
      // A path to no file of this project means that the report may be about other code, so silence proves nothing.
      const foreign = findings.some(item => item.locations.some(({path}) => !inventory.has(path) && (path.startsWith('../') || !existsSync(resolve(config.root,path)))));
      const limitations = failure ? [failure] : [];
      let detail = failure ?? staticSummary({format:adapter.format,count:located.length,status,scoped:!!scope || !!adapter.scope});
      if (scope?.incomplete) detail += ' bflog skipped audited files.';
      if (dropped) {
        const message = `${dropped} ${adapter.run} findings outside the inventory were dropped.`;
        limitations.push(message);
        detail += ' '+message+' Per-file zeros remain valid for successfully scanned files.';
      }
      return imported(located,[{...measurement,...scope,status,detail,dropped,incomplete:foreign || scope?.incomplete}],limitations);
    } catch (error) {
      const detail = `Static analysis import failed for ${adapter.run}: ${String(error)}`;
      return imported<StaticFinding[]>([],[{...measurement,status:failure ? 'failed' : 'unmeasured',detail:failure ?? detail}],failure ? [failure,detail] : [detail]);
    }
  });
  return imported(readings.flatMap(r => r.data), readings.flatMap(r => r.tools), readings.flatMap(r => r.limitations));
}

function importChurn(config: AuditConfig, identity: Snapshot, { files, saveLog }: Readonly<{ files: readonly SourceFile[]; saveLog: boolean }>) {
  const churnEnd = identity.asOf ?? identity.startedAt;
  const churnSince = new Date(Date.parse(churnEnd) - config.churnDays * 86400000).toISOString();
  // The log can be available even when Git fails to describe the repository afterwards.
  let history: ReturnType<typeof parseHistory> | null = null;
  let limitations: readonly string[] = [];
  try {
    const raw = git(config.root, 'log', `--since=${churnSince}`, `--until=${churnEnd}`, '--no-merges', '--no-renames', '--format='+historyFormat, '--numstat', '-z', identity.commit, ...cutCommits(config.root).map(sha => '^' + sha));
    if (saveLog) {
      mkdirSync(resolve(config.output,'evidence'),{recursive:true});
      writeFileSync(resolve(config.output, 'evidence/churn.log'), raw);
    }
    history = parseHistory(raw,config.provenance,{ end: Date.parse(churnEnd), weeks: Math.ceil(config.churnDays / 7), scope: new Set(files.map(file => file.path)) });
    const shallow = git(config.root, 'rev-parse', '--is-shallow-repository') === 'true';
    if (shallow) limitations = ['Git history is shallow; churn may be incomplete.'];
    return imported({ history, churnSince, churnEnd }, [{ name: 'Git churn', version: git(config.root, '--version'), status: shallow ? 'partial' : 'measured', detail: `${churnSince} through ${churnEnd}; non-merge commits reachable from audited HEAD. Renames count as delete/add; working changes excluded.` }], limitations);
  } catch { return imported({ history, churnSince, churnEnd }, [], [...limitations, 'Git history unavailable; churn is unmeasured.']); }
}

type FileReadings = Readonly<{ files: readonly SourceFile[]; coverage: readonly CoverageFile[]; mutation: ReadonlyMap<string,Mutation | null>; functions: ReadonlyMap<string,FunctionMetric[]>; history: ReturnType<typeof parseHistory> | null }>;
function measureFiles(config: AuditConfig, { files, coverage, mutation, functions, history }: FileReadings) {
  const churn = history?.churn, weeks = Math.ceil(config.churnDays / 7);
  const measuredFiles = files.map(file => ({ ...file,
    mutation: mutation.get(file.path) ?? null,
    coverage: coverage.find(item => item.path === file.path) ?? null,
    functions: file.path.endsWith('.d.ts') ? [] : functions.get(file.path) ?? null,
    churn: churn ? churn[file.path] ?? { commits: 0, added: 0, deleted: 0 } : null,
    weekly: history ? history.weekly[file.path] ?? Array<number>(weeks).fill(0) : null,
  }));
  for (const file of measuredFiles) if (file.coverage && Object.keys(file.coverage.lines).some(line => Number(line) > file.source.split('\n').length)) throw new Error(`Coverage lines exceed source length: ${file.path}`);
  return measuredFiles;
}

function importTestInventory(config: AuditConfig, files: readonly SourceFile[]) {
  const tests = config.testInventory ? readJson<TestExample[]>(resolve(config.root, config.testInventory)) : files.filter(file => file.role === 'test' && /\.[cm]?[jt]sx?$/.test(file.path)).flatMap(file => extractTests(file.path, file.source, { classification: config.classifications?.[file.path] }));
  if (!Array.isArray(tests)) throw new Error('Invalid test inventory: expected an array');
  const testIds = new Set<string>();
  for (const item of tests) {
    if (!item || !['id', 'path', 'name', 'type', 'classification'].every(key => typeof item[key as keyof TestExample] === 'string' && String(item[key as keyof TestExample]).trim()) || testIds.has(item.id)) throw new Error('Invalid test inventory: missing fields or duplicate ID');
    testIds.add(item.id);
    const file = files.find(file => file.path === item.path);
    if (!file || !Number.isInteger(item.line) || !Number.isInteger(item.endLine) || item.line < 1 || item.endLine < item.line || item.endLine > file.source.split('\n').length) throw new Error(`Invalid test inventory: ${item.id}`);
  }
  return imported(tests, [], config.testInventory ? [] : ['Automatic test inventory covers literal JS/TS test()/it() declarations. Skipped tests, generated cases, aliases outside recognized imports, and other languages require an explicit inventory.']);
}

function reviewContext(config: AuditConfig, identity: Snapshot, { measuredFiles, tests, runs }: Readonly<{ measuredFiles: readonly SourceFile[]; tests: readonly TestExample[]; runs: readonly Run[] }>) {
  const reviewPath = config.review && resolve(config.root, config.review);
  const backfill = !!identity.asOf && config.state === undefined && config.fixes === undefined;
  const audits = backfill ? null : loadAudits(config, measuredFiles, identity.sourceDigest);
  const reviewed = audits?.audits.filter(record => record.sourceDigest !== identity.sourceDigest && record.findings !== null);
  const comparison = audits && !identity.asOf ? comparisonRecord(audits.audits, identity.sourceDigest, config.compareTo) : undefined;
  const review = reviewPath && existsSync(reviewPath) ? validateReview(readJson(reviewPath), { expectedDigest: identity.sourceDigest, files: measuredFiles, tests, runs, history: reviewed, resolutionBase: comparison ?? null }) : null;
  return { backfill, audits, comparison, review };
}

function attachJudgment(config: AuditConfig, report: Report, { backfill, imports }: Readonly<{ backfill: boolean; imports: ReturnType<typeof staticImports> }>) {
  const rules = backfill ? null : readConventions(config,report);
  const map = loadMap(config, report, imports);
  const withMap = map ? { ...report, map } : report;
  const mapped: Report = { ...withMap, conventions: conventionReport(rules,withMap,imports) };
  const fixes = backfill ? null : loadFixes(config, mapped);
  const tracked: Report = fixes ? { ...mapped, fixes: fixes.data } : mapped;
  // The tour comes last because its steps may stand on the map and on tracked fixes.
  const tour = loadTour(config, tracked);
  return { tracked, fixes, tour };
}

function compareSnapshot(config: AuditConfig, { tracked, fixes, tour }: ReturnType<typeof attachJudgment>, { audits, comparison }: ReturnType<typeof reviewContext>) {
  const fileIndex = buildFileIndex(tracked);
  const record = audits && auditRecord(tracked, fileIndex, { baseline: audits.committed.find(r => r.sourceDigest === tracked.sourceDigest), coverageRun: config.coverage?.run });
  const changes = comparison && record ? compareAudits(comparison, record, tracked.review?.resolved ?? []) : null;
  const trend = audits && record && !tracked.asOf ? { trend: auditTrend(auditSeries(audits.audits, record)) } : {};
  return { report: { ...tracked, ...trend, ...(tour ? { tour } : {}), ...(tracked.asOf ? {} : { changes }) }, fileIndex, audits: audits && record ? { ...audits, record } : null, fixes };
}

export function collectAudit(config: AuditConfig, {saveChurnLog = true} = {}) {
  const { files, identity, runs } = verifiedSnapshot(config);
  const coverage = importCoverage(config, runs);
  const mutation = importMutation(config,runs,files);
  const functions = importCode(config,runs,files);
  const diagnostics = importStaticAnalysis(config, runs, files);
  const churn = importChurn(config, identity, { files, saveLog: saveChurnLog });
  const measuredFiles = measureFiles(config, { files, coverage: coverage.data, mutation: mutation.data, functions: functions.data.readings, history: churn.data.history });
  const inventory = importTestInventory(config, files);
  const samples = sampleTests(inventory.data, config.sampleSeed);
  const context = reviewContext(config, identity, { measuredFiles, tests: inventory.data, runs });
  const skeleton = staticImports(files), pkg = readPackage(config.root);
  const dependencies = importDependencies(config,files,skeleton);
  const orphans = importOrphans(config,{files,imports:skeleton,pkg:pkg.data}), docs = importDocs(config,pkg.data);
  const provenance = importProvenance(config,{head:identity.commit,files,history:churn.data.history});
  const reads = context.backfill ? {} : importReads(config,files);
  const imports = [provenance,coverage, mutation, functions, diagnostics, churn, inventory, pkg, orphans, docs, dependencies];
  const architecture = architectureReadings(files.filter(f=>f.role==='source').map(f=>f.path),key=>{
    const run = runs.find(r=>r.id==='bflog-'+key);
    if (!run || run.status==='skipped') return undefined;
    if (run.status!=='passed') throw Error(run.note);
    return readJson(resolve(config.output,run.log));
  });
  const report: Report = { architecture, gate:config.gate, configDigest:identity.configDigest, commandIds:config.commands.map(c => c.id),
    activity: churn.data.history?.activity, provenance:provenance.data,...reads,schemaVersion: 1, name: config.name, generatedAt: new Date().toISOString(), root: config.root, commit: identity.commit, branch: identity.branch, dirty: identity.dirty, sourceDigest: identity.sourceDigest, scope: config.scope,
    limitations: [...config.limitations, ...imports.flatMap(i => i.limitations)], files: measuredFiles, tests: inventory.data, samples, sampleSeed: config.sampleSeed, runs, clones: [], duplicates: functions.data.duplicates,
    dependencies:dependencies.data, mutationRun:config.mutation?.run, orphans: orphans.data, docs: docs.data, coverageRun: config.coverage?.run,
    tools: imports.flatMap(i => i.tools), churnSince: churn.data.churnSince, churnEnd: churn.data.churnEnd, review: context.review, staticFindings: diagnostics.data, ...(identity.asOf ? { asOf: identity.asOf } : {}) };
  return {...compareSnapshot(config, attachJudgment(config, report, { backfill: context.backfill, imports: skeleton }), context),saveBlame:provenance.save};
}
