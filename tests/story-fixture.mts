import { buildMap } from '../scripts/map-core.mts';
import type { Finding, Fix, FixCheck, Report, Review, Tour } from '../scripts/model.mts';
import { mapInput, mapReport } from './map-fixture.mts';

const finding = (id: string, title: string, line: number): Finding => ({ id, title, computed: 'fp_' + id.slice(1).padStart(12, '0'), fingerprint: 'fp_' + id.slice(1).padStart(12, '0'), severity: 'high', principle: 'No unspoken side effects', observation: `${title} observed.`, consequence: 'A caller is surprised.', recommendation: 'Name the effect.', confidence: 'verified', evidence: [{ path: 'app/routes.ts', line }], counterevidence: 'None found.', verification: 'Read the callers.' });
export const storyReview: Review = { sourceDigest: 'digest', reviewedAt: '2026-12-01T00:00:00.000Z', scope: 'Fixture review.', limitations: [], principles: [finding('P1', 'Route enqueues without validation', 2), finding('P2', 'Queue grows without bound', 1), finding('P3', 'Orphan export', 1)], patterns: [], tests: [], checklist: [] };
/** Coverage came from a passing suite, one analyzer declared its scan of routes.ts, and the map is drawn. */
const measured: Report = { ...mapReport, review: storyReview,
  runs: [{ id: 'unit', command: ['node', '--test'], startedAt: '', finishedAt: '', exitCode: 0, status: 'passed', note: '', log: 'evidence/unit.log', logSha256: '', artifacts: [] }, { id: 'regression', command: ['node', '--test', 'r.test.ts'], startedAt: '', finishedAt: '', exitCode: 1, status: 'failed', note: '', log: 'evidence/regression.log', logSha256: '', artifacts: [] }],
  tools: [{ name: 'tsc', version: '6', status: 'passed', detail: '', family: 'static', paths: ['app/routes.ts'] }],
  files: mapReport.files.map(file => file.path === 'app/routes.ts' ? { ...file, functions: [{ name: 'post', line: 2, endLine: 2, complexity: 7, tokens: 9, nloc: 1, parameters: 0 }] } : file) };
export const storyReport: Report = { ...measured, map: buildMap(mapInput, measured) };

export const fix = (id: string, check: FixCheck, extra: Partial<Fix> = {}): Fix => ({ id, title: `Fix ${id}`, why: 'It surprised a caller.', findings: [], check, history: [], ...extra });
export const storyTour: Tour = { sourceDigest: 'digest', title: 'Job intake in four stops',
  briefing: { summary: 'A route hands jobs to an in-memory queue.', points: ['The route enqueues without validation.', 'Nothing bounds the queue.'], unmeasured: ['Coverage exists for one file.'] },
  chapters: [
    { id: 'intake', title: 'How a job arrives', summary: 'Follow one request.', steps: [
      { id: 'the-route', title: 'The route', body: 'Requests land here.\n\nNothing checks the body.', anchor: { kind: 'source', path: 'app/routes.ts', line: 2 } },
      { id: 'the-handoff', title: 'The handoff', body: 'The enqueue step carries the job.', anchor: { kind: 'map', flow: 'intake', step: 'enqueue' } },
    ] },
    { id: 'risks', title: 'What can go wrong', steps: [
      { id: 'unvalidated', title: 'Unvalidated input', body: 'This is the first finding to fix.', anchor: { kind: 'finding', id: 'P1' } },
      { id: 'tracked', title: 'The tracked fix', body: 'Coverage on the route is the acceptance check.', anchor: { kind: 'fix', id: 'F-1' } },
    ] },
  ] };
