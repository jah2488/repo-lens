import assert from 'node:assert/strict';

/** @param {import('@playwright/test').Page} page @param {string} url @param {string} screenshot */
export async function checkBrowser(page, url, screenshot) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  /** @type {string[]} */
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  const nav = page.getByRole('navigation', {name:'Audit sections'});
  assert.deepEqual(await nav.getByRole('heading').allTextContents(),['Read','Understand','Quality','Consistency','Track']);
  assert.deepEqual(await nav.getByRole('group',{name:/^understand$/i}).getByRole('link').allTextContents(),['Map','Understanding','Files']);
  await page.getByRole('link', { name: 'Coverage', exact: true }).click();
  await page.locator('#coverage-files .ghead').getByText('Source file').waitFor();
  assert.equal(await nav.getByRole('link',{name:'Coverage',exact:true}).getAttribute('aria-current'),'page');
  await page.getByLabel('Search files').fill('a.ts');
  assert.equal(await page.locator('#file-rows .grow').count(), 1);
  await page.getByRole('button', { name: 'Inspect lib/a.ts' }).click();
  assert.equal(await page.locator('#source-dialog').isVisible(), true);
  assert.match(await page.locator('#source-code').innerText(), /return a \+ b/);
  await page.getByRole('button', { name: 'Next uncovered line' }).click();
  assert.equal(await page.locator('#source-code .selected').getAttribute('data-line'), '2');
  await page.getByRole('button', { name: 'Close source' }).click();
  await page.getByRole('link', { name: 'Test samples', exact: true }).click();
  await page.getByRole('heading', { name: 'Read the tests as code' }).waitFor();
  assert.equal(await nav.getByRole('link',{name:'Test samples'}).getAttribute('aria-current'),'page');
  assert.match(await page.locator('main').innerText(), /Exact output/);
  await page.getByRole('button', { name: 'Read test: adds' }).click();
  assert.match(await page.locator('#source-code').innerText(), /assert.equal/);
  await page.getByRole('button', { name: 'Close source' }).click();
  // A count pill joins the accessible name, so each link matches by its label. The findings page repeats Principles and Patterns as its own links, so the search stays in the sidebar.
  for (const section of ['Hotspots', 'Principles', 'Patterns', 'Run evidence']) await page.locator('.side nav').getByRole('link', { name: new RegExp(`^${section}( \\d+)?$`) }).click();
  await page.getByRole('heading', { name: 'Evidence and limits' }).waitFor();
  const gate = page.locator('section').filter({has:page.getByRole('heading',{name:'Gate',exact:true})});
  assert.match(await gate.innerText(),/failedCommands.*fail.*tests \(failed\)/s);
  assert.match(await page.locator('#run-state').innerText(),/partial.*1 of 1 command failed or blocked/s);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  assert.deepEqual(errors, []);
  await page.screenshot({ path: screenshot, fullPage: true });
  return { passed: true, checks: ['coverage search', 'source inspection', 'uncovered-line navigation', 'test review', 'six sections', 'failure evidence', '390px layout', 'no page errors'] };
}
