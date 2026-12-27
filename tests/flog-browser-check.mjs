import assert from 'node:assert/strict';

/** @param {import('@playwright/test').Page} page @param {string} url @param {string} screenshot */
export async function checkFlogBrowser(page, url, screenshot) {
  await page.goto(url);
  // A fragment-only navigation can otherwise retain a previous report at the same URL.
  await page.reload();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('link', { name: /^Hotspots( \d+)?$/ }).click();
  await page.getByRole('heading', { name: 'By check' }).waitFor();
  await page.getByRole('button', { name: 'Flog TS', exact: true }).click({ timeout: 2000 });
  const raw = await page.locator('#report-data').textContent();
  /** @type {import('../scripts/model.mts').Report} */
  const report = JSON.parse(raw || '{}');
  const expected = report.files.flatMap(file => (file.functions ?? []).flatMap(fn => fn.flog ? [{ path: file.path, fn, score: fn.flog }] : [])).sort((a, b) => b.score.score - a.score.score)[0];
  assert.ok(expected, 'Report contains Flog measurements');
  await page.locator('.flog-explain').first().click();
  assert.equal(await page.locator('#source-dialog').isVisible(), true);
  assert.match(await page.locator('#flog-explanation').innerText(), /flog-ts\/1/);
  assert.equal(await page.locator('[data-contribution]').count(), expected.score.contributions.length);
  const first = expected.score.contributions[0];
  if (first) {
    await page.locator('[data-contribution] [data-jump]').first().click();
    assert.equal(await page.locator('#source-code .selected').getAttribute('data-line'), String(first.line));
  }
  await page.locator('.source-scroll').evaluate(element => { element.scrollTop = 0; });
  await page.screenshot({ path: screenshot });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await page.getByRole('button', { name: 'Close source' }).click();
  await page.getByRole('button', { name: 'Duplication', exact: true }).click();
  if (report.clones.some(clone => clone.method === 'ast')) assert.match(await page.locator('#hotspot-content').innerText(), /AST similarity/);
  return { passed: true, function: `${expected.path}:${expected.fn.line}`, contributions: expected.score.contributions.length, checks: ['weighted ranking', 'contribution explanation', 'source-line jump', 'mobile layout', 'structural clone labeling'] };
}
