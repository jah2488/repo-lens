import { digest } from './core.mts';
import type { AuditRecord, AuthoredFinding, Finding, Review, SourceFile } from './model.mts';

export const isFingerprint = (value: unknown): value is string => typeof value === 'string' && /^fp_[0-9a-f]{12}$/.test(value);

export function identifyReview(review: Review<AuthoredFinding>, files: readonly SourceFile[], history: readonly AuditRecord[] | AuditRecord = []): Review {
  const reviewed = 'sourceDigest' in history ? [history] : history;
  const prior = reviewed.at(-1)?.findings ?? [];
  const retained = reviewed.toReversed().flatMap(record => record.findings ?? []);
  const identify = (finding: AuthoredFinding): Finding => {
    for (const field of ['computed', 'fingerprint']) if (Object.hasOwn(finding, field)) throw new Error(`Finding ${finding.id} cannot author ${field}`);
    if (typeof finding.id !== 'string' || finding.id.startsWith('fp_')) throw new Error(`Invalid finding id: ${finding.id}`);
    const anchors = finding.evidence.map(({ path, line }) => {
      const spans = files.find(file => file.path === path)!.functions ?? [];
      const span = spans.filter(fn => fn.line <= line && line <= fn.endLine).sort((a, b) => (a.endLine - a.line) - (b.endLine - b.line))[0];
      if (!span?.name || span.name.startsWith('(')) return path + '#';
      const ordinal = spans.filter(other => other.name === span.name).sort((a, b) => a.line - b.line).indexOf(span) + 1;
      return path + '#' + span.name + (ordinal > 1 ? '~' + ordinal : '');
    });
    const computed = 'fp_' + digest(finding.principle + '\n' + [...new Set(anchors)].sort().join('\n')).slice(0, 12);
    const match = retained.find(item => item.computed === computed);
    if (finding.continues !== undefined) {
      const previous = prior.find(item => item.fingerprint === finding.continues);
      if (!previous) throw new Error(`Finding ${finding.id} continues ${finding.continues}, which the previous review does not report`);
      if (match && match.fingerprint !== previous.fingerprint) throw new Error(`Finding ${finding.id} matches ${match.fingerprint} but continues ${previous.fingerprint}`);
      if (previous.principle === undefined) throw new Error(`Finding ${finding.id} continues ${previous.fingerprint}, whose previous record predates principle tracking`);
      if (previous.principle !== finding.principle) throw new Error(`Finding ${finding.id} under ${finding.principle} continues ${previous.fingerprint} under ${previous.principle}`);
    }
    return { ...finding, computed, fingerprint: match?.fingerprint ?? finding.continues ?? computed };
  };
  const principles = review.principles.map(identify), patterns = review.patterns.map(identify);
  const seen = new Map<string, string>();
  for (const { id, fingerprint } of [...principles, ...patterns]) {
    if (seen.has(fingerprint)) throw new Error(`Findings ${seen.get(fingerprint)} and ${id} share ${fingerprint}: they cite the same functions under the same principle. Merge them or cite the lines that distinguish them.`);
    seen.set(fingerprint, id);
  }
  return { ...review, principles, patterns };
}
