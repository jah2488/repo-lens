import test from 'node:test';
import { globSync, mkdirSync, mkdtempSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { render } from '../scripts/audit.mts';
import { buildMap, type MapInput } from '../scripts/map-core.mts';
import { checkMap, checkMapAbsent, checkMapCompared } from './map-browser-check.mjs';
import { mapDiff as base, mapInput, mapReport } from './map-fixture.mts';

const hostile = '<img src=x onerror=window.__xss=1>';
const compared: MapInput = { ...mapInput,
  nodes: [...mapInput.nodes.map(node => node.id === 'worker' ? { ...node, label: hostile } : node), { id: 'legacy', label: 'Legacy sender', kind: 'function', lane: 'lib', removed: true, files: [{ path: 'lib/legacy.ts' }] }],
  edges: [...mapInput.edges, { id: 'queue-legacy', from: 'queue', to: 'legacy', kind: 'call', label: 'send one', removed: true, files: [{ path: 'lib/legacy.ts', startLine: 2 }] }] };

test('map page selects cards, arrows, flow steps and tables, and keeps unmeasured visible', async () => {
  mkdirSync('.agents/screenshots/ui', { recursive: true });
  const output = mkdtempSync(resolve('.agents/screenshots/ui/map-'));
  const [bare, diffed] = ['bare', 'diffed'].map(name => { const path = resolve(output, name); mkdirSync(path); return path; });
  render({ ...mapReport, map: buildMap(mapInput, mapReport) }, output);
  render({ ...mapReport, map: buildMap(compared, mapReport, { diff: base }) }, diffed);
  render(mapReport, bare);
  const cached = globSync(`${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-mac-*/chrome-headless-shell`).sort().at(-1);
  const browser = await chromium.launch({ headless: true, executablePath: process.env.REPO_LENS_BROWSER ?? cached });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await checkMap(page, pathToFileURL(resolve(output, 'index.html')).href, resolve(output, 'map.png'));
    await checkMapCompared(page, pathToFileURL(resolve(diffed, 'index.html')).href, hostile);
    await checkMapAbsent(page, pathToFileURL(resolve(bare, 'index.html')).href);
  } finally { await browser.close(); }
});
