import test from 'node:test';
import { globSync, mkdirSync, mkdtempSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { render } from '../scripts/audit.mts';
import { observeFixes } from '../scripts/fixes-core.mts';
import { buildTour } from '../scripts/tour-core.mts';
import type { Report } from '../scripts/model.mts';
import { checkStory, checkStoryAbsent, checkStoryUnreviewed } from './story-browser-check.mjs';
import { fix, storyReport, storyTour } from './story-fixture.mts';

const hostile = '<img src=x onerror=window.__xss=1>';
const held = { sourceDigest: 'older', commit: 'aaa1111', observedAt: '2026-11-01T00:00:00.000Z', state: 'met' as const, value: 'passed (exit 0)' };
const ledger = { version: 1 as const, fixes: [
  fix('F-1', { kind: 'coverage', path: 'app/routes.ts', atLeast: 80 }, { title: hostile, findings: ['fp_000000000001', 'fp_000000000099'] }),
  fix('F-2', { kind: 'command', run: 'regression' }, { history: [held] }),
  fix('F-3', { kind: 'review' }),
  fix('F-4', { kind: 'command', run: 'unit' }, { withdrawn: 'The queue was deleted.' }),
  fix('F-5', { kind: 'review', verdict: { sourceDigest: 'digest', state: 'open', note: 'The effect is still unnamed.', evidence: [{ path: 'app/routes.ts', line: 2 }] } }),
] };
// Runs carry no artifacts on disk here, so render has no evidence hashes to verify.
const bare: Report = { ...storyReport, runs: [] };
const tracked: Report = { ...bare, fixes: observeFixes(ledger, storyReport, { path: 'fixes.json', coverageRun: 'unit' }) };

test('tour walks cited stops in order and the fixes page shows each measured state', async () => {
  mkdirSync('.agents/screenshots/ui', { recursive: true });
  const output = mkdtempSync(resolve('.agents/screenshots/ui/story-'));
  const [absent, unreviewed] = ['absent', 'unreviewed'].map(name => { const path = resolve(output, name); mkdirSync(path); return path; });
  render({ ...tracked, tour: buildTour(storyTour, tracked) }, output);
  render(bare, absent);
  render({ ...bare, review: null, fixes: { ...observeFixes(ledger, { ...storyReport, review: null }, { path: 'fixes.json', coverageRun: 'unit' }), committed: true } }, unreviewed);
  const cached = globSync(`${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-mac-*/chrome-headless-shell`).sort().at(-1);
  const browser = await chromium.launch({ headless: true, executablePath: process.env.REPO_LENS_BROWSER ?? cached });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await checkStory(page, pathToFileURL(resolve(output, 'index.html')).href, resolve(output, 'story.png'), hostile);
    await checkStoryAbsent(page, pathToFileURL(resolve(absent, 'index.html')).href);
    await checkStoryUnreviewed(page, pathToFileURL(resolve(unreviewed, 'index.html')).href);
  } finally { await browser.close(); }
});
