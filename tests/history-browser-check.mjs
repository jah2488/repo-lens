import assert from 'node:assert/strict';

/** @param {import('@playwright/test').Page} page @param {string} url @param {string} screenshot */
export async function checkHistory(page, url, screenshot) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(url + '#history');
  await page.getByRole('heading', { name: 'History', exact: true }).waitFor({ timeout: 3000 });
  assert.ok(await page.locator('[data-history-chart]').count() >= 4);
  assert.ok(await page.locator('#history-runs tbody tr').count() >= 2);
  const before = page.getByLabel('Before snapshot');
  const after = page.getByLabel('After snapshot');
  await before.selectOption({ index: 0 });
  await after.selectOption({ index: (await after.locator('option').count()) - 1 });
  await page.getByLabel('Filter historical files').fill('src/a.mjs');
  assert.equal(await page.locator('#history-files tbody tr:not([hidden])').count(), 1);
  const tableWrap = page.locator('#history-files').locator('..');
  await tableWrap.evaluate(element => { element.scrollLeft = element.scrollWidth; });
  const viewport = await tableWrap.boundingBox();
  const identity = await page.locator('#history-files tbody tr:not([hidden]) td').first().boundingBox();
  assert.ok(viewport && identity && identity.x >= viewport.x - 1, 'File identity stays visible during horizontal scroll');
  await page.getByRole('button', { name: 'Compare source for src/a.mjs', exact: true }).click();
  await page.getByText('Changed region', { exact: true }).waitFor();
  assert.match(await page.locator('#history-source-before').innerText(), /return 1/);
  assert.match(await page.locator('#history-source-after').innerText(), /return 2/);
  await page.getByRole('button', { name: 'Close source comparison', exact: true }).click();
  await page.getByRole('button', { name: 'Create history task for src/a.mjs', exact: true }).click();
  const markdown = await page.getByLabel('Markdown preview').inputValue();
  assert.match(markdown, /Before snapshot/); assert.match(markdown, /After snapshot/);
  assert.match(markdown, /Awaiting verification/);
  assert.equal(await page.locator('#task-mode option[value="fix"]').isDisabled(), true);
  await page.getByRole('button', { name: 'Close task editor' }).click();
  await page.getByLabel('Toggle dark mode').click();
  await page.screenshot({ path: screenshot });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  return { passed: true, checks: ['timeline charts', 'run states', 'date pair', 'file filter', 'sticky file identity', 'verified source comparison', 'comparison task and checklist', 'theme', 'mobile containment'] };
}

/** @param {import('@playwright/test').Page} page @param {string} url */
export async function checkHistorySourceRace(page, url) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(url + '#history');
  await page.getByLabel('Filter historical files').fill('');
  await page.evaluate(() => {
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    let first = true;
    crypto.subtle.digest = async (algorithm, data) => {
      const hold = first; first = false;
      const result = await digest(algorithm, data);
      if (hold) await new Promise(resolve => {
        document.documentElement.dataset.historyDigestWaiting = 'true';
        document.documentElement.addEventListener('release-history-digest', () => resolve(undefined), { once: true });
      });
      return result;
    };
  });
  await page.locator('[data-history-source]').nth(0).click();
  await page.waitForFunction(() => document.documentElement.dataset.historyDigestWaiting === 'true');
  await page.getByRole('button', { name: 'Close source comparison', exact: true }).click();
  await page.locator('[data-history-source]').nth(1).click();
  await page.getByText('Changed region', { exact: true }).waitFor();
  const expected = await page.locator('#history-source-content').innerText();
  await page.evaluate(() => {
    document.documentElement.dispatchEvent(new Event('release-history-digest'));
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  assert.equal(await page.locator('#history-source-content').innerText(), expected, 'Stale source request cannot replace the newer comparison');
  await page.getByRole('button', { name: 'Close source comparison', exact: true }).click();
  return { passed: true, check: 'source request identity' };
}
