import type { Diff, MapInput } from '../scripts/map-core.mts';
import type { Report, SourceFile } from '../scripts/model.mts';

const file = (path: string, source: string, extra: Partial<SourceFile> = {}): SourceFile => ({ path, source, sha256: path, role: 'source', mutation: null, coverage: null, functions: [], churn: null, ...extra });
export const mapFiles = [
  file('app/routes.ts', "import { enqueue } from '../lib/queue.ts';\nexport const post = () => enqueue({ id: 1 });\n", { coverage: { path: 'app/routes.ts', lines: { '1': 1, '2': 0 }, metrics: { lines: { covered: 1, total: 2 }, branches: null, functions: null } }, churn: { commits: 4, added: 9, deleted: 1 } }),
  file('lib/queue.ts', "import { jobs } from './schema';\nexport const enqueue = (job: unknown) => jobs.push(job);\n"),
  file('lib/schema.ts', 'export const jobs: unknown[] = [];\n// create table jobs (\n//   id uuid primary key,\n//   payload jsonb\n// )\n'),
  file('lib/worker.ts', "import { jobs } from './schema.ts';\nexport const drain = () => jobs.splice(0);\n"),
  file('lib/orphan.ts', 'export const unused = 1;\n'),
];
export const mapInput: MapInput = {
  sourceDigest: 'digest', title: 'Job intake', limitations: [],
  lanes: [{ id: 'app', label: 'App' }, { id: 'lib', label: 'Library' }, { id: 'ext', label: 'External' }],
  nodes: [
    { id: 'routes', label: 'POST /jobs', kind: 'route', lane: 'app', files: [{ path: 'app/routes.ts' }] },
    { id: 'queue', label: 'Queue', kind: 'queue', lane: 'lib', files: [{ path: 'lib/queue.ts' }, { path: 'lib/schema.ts' }] },
    { id: 'worker', label: 'Worker', kind: 'job', lane: 'lib', files: [{ path: 'lib/worker.ts' }] },
    { id: 'mailer', label: 'Mail API', kind: 'external', lane: 'ext', files: [] },
  ],
  edges: [
    { id: 'routes-queue', from: 'routes', to: 'queue', kind: 'call', label: 'enqueue', files: [{ path: 'app/routes.ts', startLine: 2 }] },
    { id: 'worker-mailer', from: 'worker', to: 'mailer', kind: 'http', label: 'send', files: [{ path: 'lib/worker.ts', startLine: 2 }] },
  ],
  flows: [{ id: 'intake', title: 'Accept a job', participants: [{ node: 'routes' }, { node: 'queue' }], messages: [{ id: 'enqueue', from: 'routes', to: 'queue', label: 'enqueue job', kind: 'async', files: [{ path: 'app/routes.ts', startLine: 2 }], payload: { request: { type: 'Job', sample: { id: 1 } } } }] }],
  dataModel: { stores: [{ id: 'main', label: 'Main', platform: 'Postgres' }], tables: [{ id: 'jobs', label: 'jobs', store: 'main', columns: [{ name: 'id', type: 'uuid', key: 'primary' }, { name: 'payload', type: 'jsonb' }], files: [{ path: 'lib/schema.ts', startLine: 2, endLine: 5 }] }] },
};
/** A base in which worker.ts is new, routes.ts gained line 2 and legacy.ts was deleted. */
export const mapDiff: Diff = { ref: 'main', sha: 'f'.repeat(40), basePaths: ['app/routes.ts', 'lib/queue.ts', 'lib/schema.ts', 'lib/legacy.ts'], baseLines: { 'lib/legacy.ts': 3 }, changed: { 'app/routes.ts': [[2, 2, 'inserted']], 'lib/legacy.ts': [] }, erased: { 'lib/legacy.ts': [[1, 3]] } };
export const mapReport: Report = { schemaVersion: 1, name: 'Fixture audit', generatedAt: '2026-12-01T00:00:00.000Z', root: '/map-fixture', commit: 'abc1234', branch: 'fixture', dirty: '', sourceDigest: 'digest', scope: 'Synthetic map fixture.', limitations: [], files: mapFiles, tests: [], samples: [], sampleSeed: 'fixture', runs: [], clones: [], tools: [], churnSince: '2026-09-01', review: null, staticFindings: [] };
