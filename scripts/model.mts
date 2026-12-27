import type { GraphDoc } from '@coldtea/pr-lens-schema';
import type { RenderAtlas } from '@coldtea/pr-lens-renderer';

export type StaticImport = Readonly<{ specifier: string; line: number; local: boolean; resolved: string | null }>;
export type ImportInventory = ReadonlyMap<string, readonly StaticImport[] | null>;
export type Detector = Readonly<
  | { kind: 'import-ban'; files: readonly string[]; except?: readonly string[]; specifier: string }
  | { kind: 'one-of'; files?: readonly string[]; except?: readonly string[]; canonical: string; alternatives: readonly string[] }
  | { kind: 'layer'; from: string; to: string }
  | { kind: 'naming'; files: readonly string[]; except?: readonly string[]; pattern: string }
  | { kind: 'pattern'; files: readonly string[]; except?: readonly string[]; forbid: string }
  | { kind: 'judged'; verdict?: Readonly<{ sourceDigest: string; note: string; conforming: number; deviants: readonly Location[] }> }
>;
export type Convention = Readonly<{ id: string; concern: string; statement: string; example: Location; detector: Detector;
  status: 'proposed' | 'confirmed'; confirmedBy?: string; confirmedAt?: string; retired?: string }>;
export type ConventionFile = Readonly<{ version: 1; rules: readonly Convention[] }>;
export type ConventionResult = Readonly<{ id: string; unscanned: readonly string[]; note: string } & (
  | { state: 'measured' | 'judged'; conforming: number; deviants: readonly Location[] }
  | { state: 'unmeasured'; conforming: null; deviants: null }
)>;
export type ConventionReport = Readonly<{ path: string; committed: boolean; rules: readonly Convention[]; results: readonly ConventionResult[] }>;
export type AuditConvention = Readonly<{ id: string; deviants: number | null; unscanned?: number }>;
export type Orphans = Readonly<{ candidates: readonly Readonly<{ path: string; reason: string }>[]; entries: number; literalEntries?: readonly string[]; unscanned: readonly string[] }>;
export type DocClaim = Readonly<{ doc: string; line: number; kind: 'path' | 'npm-script' | 'make-target'; text: string; resolves: boolean }>;
export type Documentation = Readonly<{ excluded: number; files: readonly string[]; claims: readonly DocClaim[] }>;
export type Origin = 'agent' | 'human' | 'unknown';
export type OriginCounts = Readonly<Record<Origin,number>>;
export type LineCounts = Readonly<Record<Origin | 'uncommitted',number>>;
export type ProvenanceConfig = Readonly<{ agents?: readonly string[]; humans?: readonly string[]; blame?: boolean }>;
export type Provenance = Readonly<{ window: OriginCounts; humansConfigured: boolean; blame: 'measured' | 'partial' | 'off' | 'unmeasured';
  /** How many of the latest commits `recent` covers. Absent from reports made before it was measured. */
  recentCommits?: number;
  files: Readonly<Record<string,Readonly<{ commits: OriginCounts | null; lines: LineCounts | null; recent?: OriginCounts | null }>>> }>;
export type ReadRecord = Readonly<{ path: string; sha256: string; start: number; end: number; outcome: 'no-findings' | 'findings'; rules: string; reader: string; recordedAt: string; mergedAt: string }>;
export type ReadLog = Readonly<{ version: 1; reads: readonly ReadRecord[] }>;
export type ReadState = 'current' | 'partial' | 'stale' | 'none';
export type ReadMeasurement = Readonly<{ state: ReadState; covered: number; readers: readonly string[]; latest: string | null }>;
export type Reads = Readonly<{ committed: boolean; files: Readonly<Record<string,ReadMeasurement>> }>;
export type Understanding = Readonly<Record<ReadState,number> & { agentLines: number | null; agentLinesRead: number | null }>;
export type Upkeep = Readonly<{ orphans: number | null; unresolvedDocClaims: number | null }>;
export type Count = Readonly<{ covered: number; total: number }>;
/** `files` inside a signal counts the node's files that signal was measured on; null means unmeasured or unreviewed. */
export type NodeSignals = Readonly<{ agentLines?: Count | null; files: number; coverage: (Count & Readonly<{ files: number }>) | null; complexity: Readonly<{ max: number; files: number }> | null; churn: number | null; findings: number | null; diagnostics: number | null }>;
export type MapReport = Readonly<{
  doc: GraphDoc; basis: Readonly<Record<string, 'measured' | 'source-supported'>>;
  unmapped: readonly Readonly<{ from: string; to: string; count: number; example: Location }>[];
  unowned: readonly string[]; signals: Readonly<Record<string, NodeSignals>>;
  base: Readonly<{ ref: string; sha: string }> | null; limitations: readonly string[];
}>;
export type MapView = Readonly<{ dark: string; light: string; width: number; height: number; atlas: RenderAtlas }>;
export type MapViews = Readonly<{ architecture: MapView; flows: Readonly<Record<string, MapView>>; dataModel: MapView | null }>;
/** What the collector evaluates on every run to say whether a tracked fix holds. `review` is the agent's own re-reading, bound to one snapshot. */
export type FixCheck = Readonly<
  | { kind: 'mutation'; path: string; atLeast: number }
  | { kind: 'dependency-imported'; name: string }
  | { kind: 'read'; path: string }
  | { kind: 'imported'; path: string }
  | { kind: 'doc-claims'; doc: string; atMost?: number }
  | { kind: 'convention'; rule: string; atMost: number }
  | { kind: 'coverage'; path: string; atLeast: number }
  | { kind: 'complexity'; path: string; function?: string; atMost: number }
  | { kind: 'clones'; path: string; other?: string; atMost?: number }
  | { kind: 'diagnostics'; path: string; rule?: string; run?: string; atMost?: number }
  | { kind: 'command'; run: string }
  | { kind: 'review'; verdict?: Readonly<{ sourceDigest: string; state: 'open' | 'met'; note: string; evidence: readonly Location[] }> }
>;
export type FixState = 'open' | 'met' | 'regressed' | 'unmeasured';
export type FixObservation = Readonly<{ sourceDigest: string; commit: string; observedAt: string; state: FixState; value: string }>;
export type Fix = Readonly<{ id: string; title: string; why: string; findings: readonly string[]; check: FixCheck; withdrawn?: string; history: readonly FixObservation[] }>;
export type FixLedger = Readonly<{ version: 1; fixes: readonly Fix[] }>;
/** `untracked` lists this review's findings that no live fix answers; null means the snapshot has no review. */
export type FixReport = Readonly<{ path: string; committed: boolean; fixes: readonly (Fix & Readonly<{ sinceCommit: readonly string[] }>)[]; untracked: readonly string[] | null }>;
export type TourAnchor = Readonly<
  | { kind: 'convention'; id: string }
  | { kind: 'finding'; id: string }
  | { kind: 'fix'; id: string }
  | { kind: 'source'; path: string; line: number; endLine?: number }
  | { kind: 'map'; node?: string; edge?: string; table?: string; flow?: string; step?: string }
>;
export type TourStep = Readonly<{ id: string; title: string; body: string; anchor: TourAnchor }>;
export type Tour = Readonly<{
  sourceDigest: string; title: string;
  briefing: Readonly<{ summary: string; points: readonly string[]; unmeasured: readonly string[] }>;
  chapters: readonly Readonly<{ id: string; title: string; summary?: string; steps: readonly TourStep[] }>[];
}>;
/** `omitted` lists this review's findings that no step reaches; null means the snapshot has no review. */
export type TourReport = Readonly<{ tour: Tour; omitted: readonly string[] | null }>;
export type CoverageFile = Readonly<{
  path: string; lines: Readonly<Record<string, number>>;
  metrics: Readonly<{ lines: Count; branches: Count | null; functions: Count | null }>;
}>;
export type TestExample = Readonly<{
  id: string; name: string; type: string; path: string; line: number; endLine: number;
  classification: string;
}>;
export type FunctionMetric = Readonly<{
  name: string; line: number; endLine: number; complexity: number; cognitive?: number; tokens: number; nloc: number; parameters: number;
  flog?: FlogMetric;
  bflog?: Readonly<{score:number; assignments:number; branches:number; calls:number}>;
}>;
export type FlogContribution = Readonly<{
  category: 'assignments' | 'branches' | 'calls'; reason: string;
  line: number; column: number; endLine: number; endColumn: number;
  weight: number; controlDepth: number; callDepth: number; points: number;
}>;
export type FlogMetric = Readonly<{
  version: 'flog-ts/1'; score: number; assignments: number; branches: number; calls: number;
  contributions: readonly FlogContribution[];
}>;
export type Mutation = Readonly<{ killed: number; survived: number; noCoverage: number; timeout: number;
  survivors: readonly Readonly<{ line: number; endLine?: number; mutator: string; replacement?: string }>[] }>;
export type Dependency = Readonly<{ name: string; ecosystem: 'npm' | 'bundler'; declared: string; group: 'runtime' | 'dev' | 'optional' | 'peer';
  resolved: string | null; imported: Readonly<{ source: number; test: number }> | null }>;
export type Dependencies = Readonly<{ importsComplete?: boolean; direct: readonly Dependency[]; undeclared: readonly Readonly<{ specifier: string; example: Location; files: number }>[];
  aliases: readonly string[]; transitive: number | null }>;
export type RecordedDependency = Readonly<{ name: string; ecosystem: string; version: string | null }>;
export type SourceFile = Readonly<{
  path: string; source: string; sha256: string; role: 'source' | 'test' | 'support';
  mutation: Mutation | null; coverage: CoverageFile | null; functions: readonly FunctionMetric[] | null;
  churn: Readonly<{ commits: number; added: number; deleted: number }> | null;
  // Commits per week across the churn window, oldest week first. Absent in reports collected before it was measured.
  weekly?: readonly number[] | null;
}>;
export type Location = Readonly<{ path: string; line: number; endLine?: number }>;
export type EvidenceAssessment = Readonly<
  | { state: 'measured' | 'source-supported' | 'needs-investigation'; note: string }
  | { state: 'reproduced-defect'; note: string; reproduction: Readonly<{ runId: string; artifact: string; expected: string; actual: string }> }
>;
export type AuthoredFinding = Readonly<{
  guidance?: Readonly<{ rationale: string; design: string; preserve: string; baseline: string; harness: string; reject: string; accept: string; evidence: readonly Location[] }>;
  continues?: string;
  id: string; title: string; severity: 'high' | 'medium' | 'low';
  principle: string; observation: string; consequence: string; recommendation: string;
  confidence?: 'verified' | 'hypothesis'; assessment?: EvidenceAssessment; evidence: readonly Location[];
  counterevidence: string; verification: string;
}>;
export type Finding = AuthoredFinding & Readonly<{ fingerprint: string; computed: string }>;
export type Resolution = Readonly<{ fingerprint: string; note: string; evidence: readonly Location[] }>;
export type AuditFile = Readonly<{ path: string; sha256: string; mutation?: Readonly<{ killed: number; total: number }> | null; lines: Count | null; complexity?: number | null; shortlisted?: boolean }>;
export type AuditFix = Readonly<{ id: string; state: FixState | 'withdrawn' }>;
export type AuditMap = Readonly<{ nodes: readonly string[]; edges: readonly string[]; tables: readonly string[] }>;
export type AuditRecord = Readonly<{
  sourceDigest: string; commit: string; generatedAt: string;
  dependencies?: readonly RecordedDependency[] | null;
  understanding?: Understanding | null;
  upkeep?: Upkeep; orphanPaths?: readonly string[];
  conventions?: readonly AuditConvention[] | null;
  files?: readonly AuditFile[]; map?: AuditMap | null; fixes?: readonly AuditFix[] | null;
  findings: readonly (Pick<Finding, 'fingerprint' | 'computed' | 'id' | 'title' | 'severity'> & Readonly<{ principle?: string; state: EvidenceAssessment['state'] }>)[] | null;
}>;
export type RecordedFinding = NonNullable<AuditRecord['findings']>[number];
export type TrendPoint = Readonly<{ commit: string; generatedAt: string; coverage: Count | null; peak: number | null; shortlisted: number | null; findings: Readonly<Record<Finding['severity'], number>> | null }>;
// Oldest audit first, the current audit last. `cleared` holds findings an earlier audit recorded and the current one lacks.
export type Trend = Readonly<{ points: readonly TrendPoint[]; cleared: readonly RecordedFinding[] }>;
export type Movement = Readonly<{ path: string; then: number | null; now: number | null; delta: number | null }>;
type Membership = Readonly<{ added: readonly string[]; removed: readonly string[] }>;
export type Changes = Readonly<{
  previous: Pick<AuditRecord, 'commit' | 'sourceDigest' | 'generatedAt'>;
  missing: Readonly<Record<'findings' | 'files' | 'map' | 'fixes' | 'conventions' | 'upkeep' | 'understanding' | 'dependencies', 'previous' | 'current' | 'both' | null>>;
  dependencies: Readonly<{ added: readonly RecordedDependency[]; removed: readonly RecordedDependency[]; changed: readonly Readonly<{ name: string; ecosystem: string; then: string; now: string }>[] }> | null;
  understanding: Readonly<{ then: Understanding; now: Understanding }> | null;
  upkeep: Readonly<{ then: Upkeep; now: Upkeep; paths: Membership | null }> | null;
  findings: Readonly<{ fresh: readonly RecordedFinding[]; persisting: readonly Readonly<{ then: RecordedFinding; now: RecordedFinding }>[];
    resolved: readonly (RecordedFinding & Resolution)[]; unreported: readonly RecordedFinding[] }> | null;
  files: (Membership & Readonly<{ coverage: readonly Movement[]; mutation: readonly Movement[]; complexity: readonly Movement[]; comparable?: Readonly<{ mutation: number; coverage: number; complexity: number }>; bothUnmeasured?: Readonly<{ mutation: number; coverage: number; complexity: number }>; shortlistEntered: readonly string[]; shortlistLeft: readonly string[] }>) | null;
  conventions: ((Membership | Readonly<{ thenOnly: readonly string[]; nowOnly: readonly string[] }>) & Readonly<{ shared: readonly Readonly<{ id: string; then: number | null; now: number | null; thenUnscanned?: number; nowUnscanned?: number }>[] }>) | null;
  map: Readonly<Record<keyof AuditMap, Membership>> | null;
  fixes: Readonly<{ added: readonly AuditFix[]; removed: readonly AuditFix[]; changed: readonly Readonly<{ id: string; then: AuditFix['state']; now: AuditFix['state'] }>[] }> | null;
}>;
export type AuditLog = Readonly<{ version: 1; audits: readonly AuditRecord[] }>;
export type TestReview = Readonly<{
  id: string; verdict: 'sound' | 'concern' | 'mixed'; intent: string; assertions: string;
  isolation: string; failureSensitivity: string; recommendation: string;
}>;
export type Review<F extends AuthoredFinding = Finding> = Readonly<{
  sourceDigest: string; reviewedAt: string; scope: string; limitations: readonly string[];
  resolved?: readonly Resolution[];
  principles: readonly F[]; patterns: readonly F[]; tests: readonly TestReview[];
  checklist: readonly Readonly<{ rule: string; status: 'reviewed' | 'finding' | 'not-reviewed'; note: string }>[];
}>;
export type Run = Readonly<{
  id: string; command: readonly string[]; startedAt: string; finishedAt: string;
  exitCode: number | null; status: 'passed' | 'failed' | 'blocked' | 'skipped';
  note: string; log: string; logSha256: string; artifacts: readonly Readonly<{ path: string; sha256: string; sourcePath?: string }>[];
}>;
export type Clone = Readonly<{ first: Location; second: Location; lines: number; tokens: number; method?: string; similarity?: number }>;
export type StaticFormat = 'sarif' | 'unused-exports';
export type StaticFinding = Readonly<{ tool: string; runId?: string; format?: StaticFormat; rule: string; severity: string; message: string; locations: readonly Location[] }>;
export type RubyMetrics = Readonly<{
  flogVersion: string; flayVersion: string; unlocatedMethods: number;
  flog: readonly Readonly<{ name: string; score: number; location: Location }>[];
  flay: readonly Readonly<{ name: string; mass: number; locations: readonly Location[] }>[];
}>;
export type FilePair = Readonly<{ first: string; second: string; commits: number }>;
export type EditGroup = Readonly<{ paths: readonly string[]; commits: readonly number[] }>;
export type GitActivity = Readonly<{
  folders: Readonly<Record<string, readonly number[]>>;
  editGroups: readonly EditGroup[];
}>;

export type Report = Readonly<{
  architecture?: import('./bflog.mts').Architecture;
  gate?: GateConfig; configDigest?: string; commandIds?: readonly string[];
  schemaVersion: 1; name: string; generatedAt: string; root: string; commit: string; branch: string;
  dirty: string; sourceDigest: string; scope: string; limitations: readonly string[];
  files: readonly SourceFile[]; tests: readonly TestExample[]; samples: readonly TestExample[];
  sampleSeed: string; runs: readonly Run[]; clones: readonly Clone[];
  duplicates?: readonly Readonly<{mass:number; identical:boolean; locations:readonly Location[]}>[];
  tools: readonly Readonly<{ name: string; version: string; status: string; detail: string; family?: 'duplication' | 'static' | 'imports'; format?: StaticFormat; dropped?: number; incomplete?: boolean; skippedPaths?: readonly string[]; paths?: readonly string[] }>[];
  churnSince: string; churnEnd?: string; review: Review | null;
  activity?: GitActivity;
  asOf?: string;
  ruby?: RubyMetrics | null; staticFindings?: readonly StaticFinding[];
  provenance?: Provenance | null; reads?: Reads | null; readReceiptKeys?: readonly string[];
  changes?: Changes | null; trend?: Trend;
  dependencies?: Dependencies | null; mutationRun?: string;
  orphans?: Orphans | null; docs?: Documentation | null; coverageRun?: string;
  conventions?: ConventionReport | null;
  map?: MapReport | null; fixes?: FixReport | null; tour?: TourReport | null;
}>;
export type CommandSpec = Readonly<{
  id: string; argv: readonly string[]; timeoutSeconds?: number; note: string;
  artifacts?: readonly string[];
}>;
export type GateConfig = Readonly<{
  regressedFixes?: boolean; openFixes?: readonly string[]; newFindings?: Finding['severity'];
  conventionDeviants?: 'rise' | 'any'; unresolvedDocClaims?: 'rise' | 'any'; orphanCandidates?: 'rise';
  undeclaredImports?: boolean; unimportedDependencies?: boolean;
  diagnostics?: readonly Readonly<{ run: string; rule?: string }>[]; failedCommands?: boolean;
}>;
export type AuditConfig = Readonly<{
  gate?: GateConfig; docsIgnore?: readonly string[];
  name: string; root: string; output: string; source: readonly string[]; tests: readonly string[];
  exclude?: readonly string[]; support?: readonly string[]; scope: string; limitations: readonly string[];
  provenance?: ProvenanceConfig;
  entries?: readonly string[]; docs?: readonly string[];
  commands: readonly CommandSpec[];
  mutation?: Readonly<{ format: 'stryker'; path: string; run: string }>;
  coverage?: Readonly<{ format: 'lcov' | 'istanbul' | 'simplecov'; path: string; run: string }>;
  classifications?: Readonly<Record<string, Readonly<{ type: string; reason: string }>>>;
  testInventory?: string; review?: string; sampleSeed: string; churnDays: number;
  compareTo?: string; map?: string; mapBase?: string; state?: string; fixes?: string; tour?: string;
  asOf?: string;
  bflog?: string;
  bblame?: string;
  staticAnalysis?: readonly Readonly<{ run: string; format: 'sarif' | 'unused-exports'; artifact?: string; scope?: readonly string[] }>[];
}>;
