import assert from 'node:assert/strict';

/** @param {import('@playwright/test').Page} page @param {string} url @param {string} screenshot @param {string} hostile */
export async function checkStory(page, url, screenshot, hostile) {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(url);
  await page.evaluate(() => localStorage.clear());
  await page.goto(url);
  assert.equal(await page.locator('.side nav a[aria-current="page"]').innerText(), 'Overview', 'the report opens on the Overview');
  await page.locator('.side nav a[href="#tour"]').click();
  await page.locator('.side nav a[aria-current="page"]', { hasText: 'Tour' }).waitFor();
  const main = page.locator('main');
  const arrive = (/** @type {number} */ stop) => page.locator('.tour-place', { hasText: `Stop ${stop} of 4` }).waitFor();
  assert.equal(await page.locator('.side nav a[aria-current="page"]').innerText(), 'Tour', 'the Tour link opens the tour');
  assert.match(await main.innerText(), /Job intake in four stops[\s\S]*A route hands jobs to an in-memory queue\.[\s\S]*The route enqueues without validation\.[\s\S]*Coverage exists for one file\./);
  assert.match(await main.innerText(), /How a job arrives[\s\S]*The route[\s\S]*The handoff[\s\S]*What can go wrong/);
  assert.match(await main.innerText(), /Findings the tour leaves out \(2\)[\s\S]*P2 Queue grows without bound[\s\S]*P3 Orphan export/);
  assert.match(await main.innerText(), /2 open[\s\S]*1 regressed[\s\S]*1 unmeasured/, 'the briefing carries the state of the tracked fixes');

  await page.getByRole('link', { name: 'Start the tour', exact: true }).click();
  await arrive(1);
  assert.match(await main.innerText(), /Chapter 1 of 2: How a job arrives[\s\S]*Stop 1 of 4[\s\S]*Requests land here\.[\s\S]*Nothing checks the body\./);
  assert.match(await page.locator('.tour-code').innerText(), /2\s*export const post/);
  assert.equal(await page.locator('.tour-code .cited').count(), 1, 'the cited line is marked inside its context');
  assert.equal(await page.getByRole('link', { name: 'Previous', exact: true }).count(), 0, 'the first stop has nothing before it');
  await page.locator('.tour-exhibit').getByRole('button', { name: 'app/routes.ts:2', exact: true }).click();
  assert.equal(await page.locator('#source-code .selected').getAttribute('data-line'), '2');
  await page.locator('#close-source').click();

  await page.getByRole('link', { name: 'Next', exact: true }).click();
  await arrive(2);
  assert.match(await main.innerText(), /Stop 2 of 4[\s\S]*The handoff/);
  assert.equal(await page.getByRole('button', { name: 'Flow: Accept a job', exact: true }).getAttribute('aria-pressed'), 'true', 'the map opens on the cited flow');
  assert.match(await page.locator('.map-panel').innerText(), /Step 1 of 1[\s\S]*enqueue job/, 'and on the cited step');
  assert.match(await page.locator('g[data-map-select="step:enqueue"]').getAttribute('class') ?? '', /selected/);

  await page.getByRole('link', { name: 'Next', exact: true }).click();
  await arrive(3);
  assert.match(await main.innerText(), /P1.*fp_000000000001/);
  assert.match(await main.innerText(), /Chapter 2 of 2: What can go wrong[\s\S]*Stop 3 of 4[\s\S]*Route enqueues without validation[\s\S]*Source-supported concern/);
  await page.locator('.tour-exhibit').getByRole('button', { name: 'Create task for P1', exact: true }).click();
  assert.match(await page.locator('#task-markdown').inputValue(), /P1: Route enqueues without validation/);
  await page.locator('#close-task').click();

  await page.getByRole('link', { name: 'Next', exact: true }).click();
  await arrive(4);
  const card = page.locator('.tour-exhibit .fix');
  assert.match(await card.innerText(), /F-1[\s\S]*Open[\s\S]*Line coverage of app\/routes\.ts at least 80%[\s\S]*50\.0% of lines \(1\/2\)/);
  assert.equal(await card.locator('h3').innerText(), hostile, 'authored text is shown as text');
  assert.equal(await page.evaluate(() => /** @type {any} */ (window).__xss), undefined);
  assert.equal(await page.locator('main img[src="x"]').count(), 0);
  assert.equal(await page.getByRole('link', { name: 'Next', exact: true }).count(), 0, 'the last stop has nothing after it');
  assert.equal(new URL(page.url()).hash, '#tour/tracked', 'each stop has its own address');
  await page.goBack();
  await arrive(3);
  assert.match(await main.innerText(), /Stop 3 of 4/);

  await page.getByRole('link', { name: /^Fixes( \d+)?$/ }).click();
  await page.locator('tr[data-fix]').first().waitFor();
  const row = (/** @type {string} */ id) => page.locator(`tr[data-fix="${id}"]`);
  assert.match(await main.innerText(), /fixes\.json/);
  assert.match(await main.locator('.scope').innerText(), /The ledger has no committed copy, so its history is taken as written\./);
  assert.match(await row('F-1').innerText(), /fp_000000000099.*not reported in this review/);
  assert.match(await row('F-1').innerText(), /Open/);
  assert.match(await row('F-2').innerText(), /Regressed[\s\S]*passed \(exit 0\)[\s\S]*failed \(exit 1\)/, 'a regressed fix shows what it measured when it held and what it measures now');
  assert.match(await row('F-3').innerText(), /Unmeasured[\s\S]*Needs re-review on this snapshot/);
  assert.match(await row('F-4').innerText(), /Withdrawn[\s\S]*The queue was deleted\./);
  assert.doesNotMatch(await row('F-3').innerText(), /\bMet\b/);
  assert.equal(await row('F-2').locator('.fix-history .pill').count(), 2, 'one mark per audited snapshot');
  assert.match(await main.innerText(), /Findings with no tracked fix \(2\)[\s\S]*P2 Queue grows without bound[\s\S]*P3 Orphan export/);
  await row('F-1').getByRole('button', { name: 'P1', exact: true }).click();
  assert.match(await page.locator('#task-markdown').inputValue(), /P1: Route enqueues/);
  await page.locator('#close-task').click();
  assert.match(await row('F-5').innerText(), /Open[\s\S]*The effect is still unnamed\./);
  await row('F-5').getByRole('button', { name: 'app/routes.ts:2', exact: true }).click();
  assert.equal(await page.locator('#source-code .selected').getAttribute('data-line'), '2', 'a verdict shows the lines it rests on');
  await page.locator('#close-source').click();
  await page.getByRole('link', { name: 'Map', exact: true }).click();
  await page.locator('.map-dark').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Architecture', exact: true }).getAttribute('aria-pressed'), 'true', 'a tour stop on a flow does not move the Map page');
  await page.getByRole('link', { name: /^Fixes( \d+)?$/ }).click();
  await page.locator('tr[data-fix]').first().waitFor();
  await page.screenshot({ path: screenshot, fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'the fixes page does not scroll sideways on a phone');
  await page.goto(url + '#tour/the-handoff');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'a tour stop does not scroll sideways on a phone');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(url + '#tour/no-such-stop');
  assert.match(await main.innerText(), /No such stop/);
  await page.emulateMedia({ colorScheme: null });
  return { passed: true };
}

/** @param {import('@playwright/test').Page} page @param {string} url */
export async function checkStoryAbsent(page, url) {
  await page.goto(url);
  assert.equal(await page.locator('.side nav a[aria-current="page"]').innerText(), 'Overview', 'a report with no tour opens on the Overview too');
  await page.goto(url + '#tour');
  assert.match(await page.locator('main').innerText(), /No tour was authored for this snapshot/);
  await page.goto(url + '#fixes');
  assert.match(await page.locator('main').innerText(), /No fix ledger was read for this snapshot/);
  return { passed: true };
}

/** @param {import('@playwright/test').Page} page @param {string} url */
export async function checkStoryUnreviewed(page, url) {
  await page.goto(url + '#fixes');
  const links = await page.locator('tr[data-fix="F-1"] .evidence').innerText();
  assert.match(links, /fp_000000000099 \(review not run\)/);
  assert.doesNotMatch(links, /not reported/);
  assert.doesNotMatch(await page.locator('main .scope').innerText(), /no committed copy/);
  assert.match(await page.locator('main').innerText(), /Findings with no tracked fix[\s\S]*Not reviewed/, 'no review is not zero untracked findings');
  return { passed: true };
}
