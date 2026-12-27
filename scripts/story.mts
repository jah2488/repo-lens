import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { checkLedger, observeFixes } from './fixes-core.mts';
import { readState, writeState } from './state.mts';
import { buildTour } from './tour-core.mts';
import type { AuditConfig, FixLedger, FixReport, Report, Tour, TourReport } from './model.mts';

type LedgerConfig = Pick<AuditConfig, 'root' | 'state' | 'fixes' | 'coverage'>;

type LoadedFixes = Readonly<{ data: FixReport; raw: Buffer }>;

export function loadFixes(config: LedgerConfig, report: Report): LoadedFixes | null {
  if (config.fixes === '') return null;
  const { local, raw, working, committed } = readState<FixLedger>(config, report, 'fixes.json');
  if (working === null || raw === undefined) return null;
  checkLedger(working, report, committed);
  return { data: observeFixes(working, report, { path: local, coverageRun: config.coverage?.run, prior: committed }), raw };
}

export function saveFixes(config: LedgerConfig, fixes: LoadedFixes | null): void {
  if (fixes) writeState(config, 'fixes.json', { value: { fixes: fixes.data.fixes.map(({ sinceCommit, ...fix }) => fix) }, expected: fixes.raw });
}

export function loadTour(config: Pick<AuditConfig, 'root' | 'tour'>, report: Report): TourReport | null {
  const path = config.tour && resolve(config.root, config.tour);
  return path && existsSync(path) ? buildTour(JSON.parse(readFileSync(path, 'utf8')) as Tour, report) : null;
}
