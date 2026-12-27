import { checkKinds, kindFor, text } from './check-kinds.mts';
import { isFingerprint } from './fingerprint.mts';
import type { Fix, FixCheck, FixLedger, FixObservation, FixReport, Report } from './model.mts';

/** Key order is not content: two copies of one record compare equal however a tool or an editor wrote them. */
const canon = (value: unknown): string => JSON.stringify(value, (_, item: unknown) => item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : 1)) : item);

const states = ['open', 'met', 'regressed', 'unmeasured'];
const observed = (item: FixObservation | null): boolean => !!item && [item.sourceDigest, item.commit, item.observedAt, item.value].every(value => typeof value === 'string') && states.includes(item.state);
/** The verdict is the agent's per-snapshot answer; everything else in a check is the commitment. */
const commitment = (check: FixCheck) => canon(check.kind === 'review' ? { kind: check.kind } : check);

function checkFixShape(fix: Fix, report: Report, seen: ReadonlySet<string>): void {
  if (typeof fix?.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$/.test(fix.id)) throw new Error(`Invalid fix id: ${String(fix?.id)}`);
  if (seen.has(fix.id)) throw new Error(`Duplicate fix ${fix.id}`);
  if (!text(fix.title) || !text(fix.why) || !Array.isArray(fix.findings) || !fix.findings.every(text) || !Array.isArray(fix.history)) throw new Error(`Fix ${fix.id} needs a title, a reason, findings and a history`);
  if (fix.withdrawn !== undefined && !text(fix.withdrawn)) throw new Error(`Fix ${fix.id} is withdrawn without a reason`);
  const check = fix.check;
  if (typeof check?.kind !== 'string' || !Object.hasOwn(checkKinds, check.kind)) throw new Error(`Fix ${fix.id} has an unknown check kind: ${String(check?.kind)}`);
  const problem = !fix.withdrawn && kindFor(check).problem(check, report);
  if (problem) throw new Error(`Fix ${fix.id} ${problem}`);
}

function checkFixHistory(fix: Fix): void {
  if (!fix.history.every(observed)) throw new Error(`Fix ${fix.id} has a malformed observation`);
  const twice = fix.history.find((item, index) => fix.history.findIndex(other => other.sourceDigest === item.sourceDigest) !== index);
  if (twice) throw new Error(`Fix ${fix.id} records snapshot ${twice.sourceDigest} twice`);
}

function comparePrior(input: FixLedger, prior: FixLedger, report: Report): void {
  // This run rewrites its own snapshot's observation, so only other snapshots' records are compared.
  const past = (fix: Fix) => fix.history.filter(item => item.sourceDigest !== report.sourceDigest);
  for (const before of prior.fixes) {
    const now = input.fixes.find(fix => fix.id === before.id);
    if (!now) throw new Error(`Fix ${before.id} was removed from the ledger. Keep it and set "withdrawn" to the reason.`);
    if (commitment(now.check) !== commitment(before.check)) throw new Error(`Fix ${before.id} changed its acceptance check. Withdraw it with a reason and track the new check under a new id.`);
    const kept = new Set(now.history.map(canon));
    if (past(before).some(item => !kept.has(canon(item)))) throw new Error(`Fix ${before.id} lost a recorded observation. History is append-only.`);
  }

}

/**
 * Rejects a ledger the collector cannot evaluate. With `prior`, the committed copy, it also rejects a dropped fix,
 * a changed acceptance check and a lost observation. Without one, authored history cannot be authenticated.
 */
export function checkLedger(input: FixLedger, report: Report, prior?: FixLedger): void {
  if (input?.version !== 1 || !Array.isArray(input.fixes)) throw new Error('Fix ledger must be version 1 with a fixes array');
  const seen = new Set<string>();
  for (const fix of input.fixes as readonly Fix[]) {
    checkFixShape(fix, report, seen);
    checkFixHistory(fix);
    seen.add(fix.id);
  }
  if (prior) comparePrior(input, prior, report);
}

function observe(fix: Fix, report: Report, coverageRun?: string): Fix {
  if (fix.withdrawn) return fix;
  const earlier = fix.history.filter(item => item.sourceDigest !== report.sourceDigest);
  const reading = kindFor(fix.check).read(fix.check, report, coverageRun);
  const state = reading.state === 'open' && earlier.some(item => item.state === 'met') ? 'regressed' : reading.state;
  const recorded = fix.history.find(item => item.sourceDigest === report.sourceDigest);
  // An unchanged reading keeps its first record, so collecting twice on one snapshot leaves the ledger as it was.
  const observation: FixObservation = recorded && recorded.state === state && recorded.value === reading.value && recorded.commit === report.commit ? recorded : { sourceDigest: report.sourceDigest, commit: report.commit, observedAt: report.generatedAt, state, value: reading.value };
  return { ...fix, history: [...earlier, observation] };
}

/** Evaluates every live fix against this audit and holds one observation per source snapshot. */
export type FixSource = Readonly<{ path: string; coverageRun?: string; prior?: FixLedger }>;

export function observeFixes(ledger: FixLedger, report: Report, source: FixSource): FixReport {
  const { path, coverageRun, prior } = source;
  checkLedger(ledger, report);
  const findings = report.review && [...report.review.principles, ...report.review.patterns];
  const fixes = ledger.fixes.map(fix => {
    const links = fix.withdrawn ? fix.findings : fix.findings.map(link => {
      if (isFingerprint(link)) return link;
      const finding = findings?.find(item => item.id === link);
      if (!finding) throw new Error(`Fix ${fix.id} cites unknown finding ${link}. Use a current finding id or a fingerprint.`);
      return finding.fingerprint;
    });
    const observed = observe({ ...fix, findings: links }, report, coverageRun);
    const committed = new Set(prior?.fixes.find(before => before.id === fix.id)?.history.map(canon));
    const sinceCommit = observed.history.filter(item => !committed.has(canon(item))).map(item => item.sourceDigest);
    return { ...observed, sinceCommit };
  });
  const answered = new Set(fixes.filter(fix => !fix.withdrawn).flatMap(fix => fix.findings));
  return { path, committed: prior !== undefined, fixes, untracked: findings?.filter(f => !answered.has(f.fingerprint)).map(f => f.id) ?? null };
}
