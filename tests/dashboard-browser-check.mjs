import assert from 'node:assert/strict';
import { worstFirst } from '../scripts/health-core.mts';

/** @param {import('@playwright/test').Page} page @param {string} url @param {string} screenshot */
export async function checkDashboard(page, url, screenshot) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(url.split('#')[0] + '#files');
  await page.reload();
  await page.locator('[data-files-view="table"]').click();
  assert.equal(await page.locator('#file-index-rows').count(), 1, 'File dashboard must be the primary workspace');
  /** @type {import('../scripts/model.mts').Report} */
  const raw = JSON.parse(await page.locator('#report-data').textContent() || '{}');
  /** @type {import('../scripts/insights.mts').FileInsight[]} */
  const index = JSON.parse(await page.locator('#file-index').textContent() || '[]');
  const shortlist = index.filter(row => row.highFamilies.length).slice(0, 5);
  await page.goto(url.split('#')[0] + '#hotspots');
  const listed = await page.locator('.card', { has: page.getByRole('heading', { name: 'The shortlist' }) }).locator('[data-file]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-file')));
  assert.deepEqual(listed, worstFirst(index).filter(row => row.shortlisted).map(row => row.path), 'the Hotspots shortlist lists every shortlisted file, worst first');
  await page.goto(url.split('#')[0] + '#files');
  await page.getByLabel('Toggle dark mode').click();
  const theme = await page.locator('html').getAttribute('data-theme');
  await page.reload();
  assert.equal(await page.locator('html').getAttribute('data-theme'), theme, 'Theme persists');
  const path = shortlist[0]?.path || raw.files[0].path;
  await page.getByLabel('Search files').fill(path);
  assert.equal(await page.locator('#file-index-rows .grow').count(), 1);
  await page.locator('#file-index-rows .grow [data-file]').click();
  const name = path.split('/').at(-1);
  await page.getByRole('heading', { name, exact: true }).waitFor();
  assert.equal(await page.locator('h1').innerText(), name, 'The file page names the file; its directory sits in the crumb');
  assert.match(await page.locator('.crumb').innerText(), new RegExp(path.split('/').slice(0, -1).join('[^]*') || 'Files'));
  for (const title of ['Coverage', 'Function measurements', 'Duplication', 'Static diagnostics', 'Agent findings', 'Test samples', 'Evidence gaps']) {
    assert.equal(await page.getByRole('heading', { name: title, exact: true }).count(), 1, title + ' visible in file focus');
  }
  assert.equal(await page.locator('#file-section-2 tbody tr').count(), raw.clones.filter(pair => pair.first.path === path || pair.second.path === path).length, 'Every clone pair for this file');
  assert.equal(await page.locator('#file-section-3 tbody tr').count(), (raw.staticFindings || []).filter(item => item.locations.some(loc => loc.path === path)).length, 'Every diagnostic for this file');
  assert.equal(await page.locator('#file-section-4 > .table-wrap > table > tbody > tr').count(), [...raw.review?.principles || [], ...raw.review?.patterns || []].filter(item => item.evidence.some(loc => loc.path === path)).length, 'Every agent finding for this file');
  if (raw.runs.some(run => ['failed', 'blocked'].includes(run.status))) {
    assert.ok((await page.locator('#file-section-0').innerText()).includes('Audit execution is partial.'), 'Failure wording stays at audit scope');
  }
  await page.getByRole('button', { name: 'View source', exact: true }).click();
  assert.equal(await page.locator('#source-title').innerText(), path);
  await page.getByRole('link', { name: 'All file results', exact: true }).click();
  assert.equal(await page.locator('#source-dialog').isVisible(), false);
  await page.getByRole('navigation', { name: 'Audit sections' }).getByRole('link', { name: 'Files', exact: true }).click();
  await page.locator('#all-files').waitFor();
  await page.getByLabel('Search files').fill('');
  await page.locator('#all-files [data-sort-key="changes"]').click();
  const values = await page.locator('#file-index-rows [data-key="commits"]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-sort')).filter(value => value !== ''));
  assert.deepEqual(values.map(Number), values.map(Number).sort((a, b) => b - a), 'Numeric header sorts descending');
  const height = await page.locator('#file-index-rows .grow').first().evaluate(node => node.getBoundingClientRect().height);
  assert.ok(height <= 40, 'Dense file rows fit within 40px');
  await page.screenshot({ path: screenshot, fullPage: false });
  await page.getByRole('navigation', { name: 'Audit sections' }).getByRole('link', { name: 'Coverage', exact: true }).click();
  await page.locator('#file-sort').waitFor();
  await page.locator('#file-sort').selectOption('churn');
  await page.getByLabel('Search files').fill('lib/');
  const commits = await page.locator('#file-rows .grow [data-col="4"]').evaluateAll(cells => cells.map(cell => Number(cell.textContent)).filter(Number.isFinite));
  assert.deepEqual(commits, commits.toSorted((a, b) => b - a), 'Coverage retains requested sort after filtering');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'Tables contain horizontal overflow');
  return { passed: true, theme, focused: path, rowHeight: height, priorityFiles: shortlist.map(row => row.path), checks: ['file focus', 'priority matrix', 'theme persistence', 'filter', 'numeric sort', 'source round trip', 'dense rows', 'mobile containment'] };
}
