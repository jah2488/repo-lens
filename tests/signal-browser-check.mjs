import assert from 'node:assert/strict';

/** Theme follows the OS until a saved choice exists. @param {import('@playwright/test').Browser} browser @param {string} url */
export async function checkThemeFollowsOs(browser, url) {
  const themeUnder = async (/** @type {'light'|'dark'} */ colorScheme) => {
    const context = await browser.newContext({ colorScheme, viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    await page.goto(url);
    const theme = await page.locator('html').getAttribute('data-theme');
    await context.close();
    return theme;
  };
  assert.equal(await themeUnder('light'), 'light', 'a light OS gives the light theme');
  assert.equal(await themeUnder('dark'), 'dark', 'a dark OS gives the dark theme');

  const context = await browser.newContext({ colorScheme: 'light', viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  await page.goto(url);
  await page.getByLabel('Toggle dark mode').click();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark', 'the toggle flips the theme');
  await page.reload();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark', 'the saved choice beats a light OS');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.getByLabel('Toggle dark mode').click();
  await page.reload();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light', 'the saved choice beats a dark OS');
  await context.close();
}

/** Page frame sizes from the boards. @param {import('@playwright/test').Page} page */
async function checkFrame(page) {
  const px = (/** @type {string} */ selector, /** @type {string} */ property) => page.locator(selector).first().evaluate((node, name) => getComputedStyle(node).getPropertyValue(name), property);
  assert.equal(await px('body', 'font-size'), '14px');
  assert.equal(await px('.side', 'width'), '232px');
  assert.equal(await px('main', 'padding'), '24px 32px 48px');
  assert.equal(await px('h1', 'font-size'), '28px');
  assert.equal(await px('.tile', 'border-radius'), '12px');
}

/** The landing page: headline, gate, legend, five tiles with honest empty states, and the look-first list. @param {import('@playwright/test').Browser} browser @param {string} url */
export async function checkOverview(browser, url) {
  const context = await browser.newContext({ colorScheme: 'dark', viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  await page.goto(url.split('#')[0]);
  /** @type {import('../scripts/insights.mts').FileInsight[]} */
  const index = JSON.parse(await page.locator('#file-index').textContent() || '[]');
  const acts = index.filter(row => row.shortlisted).length;
  assert.equal(await page.locator('.side nav a[aria-current="page"]').innerText(), 'Overview', 'the report opens on the Overview');
  assert.match(await page.locator('h1').innerText(), new RegExp(`^(${acts === 0 ? 'No' : '\\w+'}) files? (need|needs) attention`));
  await checkFrame(page);
  assert.deepEqual(await page.locator('.tile .eyebrow').allTextContents(), ['Shortlist', 'Peak complexity', 'Open findings', 'Line coverage', 'Agent-credited code']);
  assert.equal(await page.locator('.tile').first().locator('.kpi').innerText(), String(acts));
  assert.equal(await page.locator('.tile svg.s-act, .tile svg.s-watch, .tile svg.s-good, .tile svg.s-none').count(), 0, 'a report with no audit history draws no trend lines');
  const coverageTile = await page.locator('.tile').nth(3).innerText();
  assert.match(coverageTile, /No history/, 'the coverage pill says the report carries no audit history');
  assert.doesNotMatch(coverageTile, /First audit/, 'a missing trend is not a first audit');
  assert.ok(await page.locator('.strip i').count() > 0, 'the rank strip has one tick per measured file');
  const rows = page.locator('#look-first .grow');
  assert.ok(await rows.count() > 0 && await rows.count() <= 8, 'Where to look first lists at most eight files');
  assert.equal(await rows.first().locator('.pill').innerText(), index.some(row => row.shortlisted) ? '◆ Investigate' : '▲ Watch');
  assert.match(await page.locator('.rowx').filter({ hasText: 'How to read' }).innerText(), /◆ Investigate[^]*▲ Watch[^]*● Good[^]*○ Unmeasured[^]*○ Not ranked[^]*test and support files, shown for reference/);
  const hotspotsPill = page.locator('.side nav a[href="#hotspots"] .pill');
  assert.equal(await hotspotsPill.innerText(), String(acts), 'the Hotspots pill counts the Act files');
  assert.match(await hotspotsPill.getAttribute('class') || '', /b-act/);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'the Overview does not scroll the page sideways at 390px');
  await context.close();
}

/** The Files page: tree, table and the Heat grid link, with filters and the empty state. @param {import('@playwright/test').Browser} browser @param {string} url */
export async function checkFilesSignal(browser, url) {
  const context = await browser.newContext({ colorScheme: 'dark', viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  await page.goto(url.split('#')[0] + '#files');
  /** @type {import('../scripts/insights.mts').FileInsight[]} */
  const index = JSON.parse(await page.locator('#file-index').textContent() || '[]');
  const acts = index.filter(row => row.shortlisted);
  assert.ok(acts.length > 0 && acts.length < index.length, 'the fixture has some, not all, files to act on');
  const treeFiles = () => page.locator('#files-tree .grow:not(.folder)').count();
  const tableRows = () => page.locator('#file-index-rows .grow').count();
  const view = (/** @type {string} */ name) => page.locator(`[data-files-view="${name}"]`).click();

  assert.deepEqual(await page.locator('.seg a').allInnerTexts(), ['Tree', 'Table', 'Heat grid']);
  assert.equal(await page.locator('.seg a[aria-current="page"]').innerText(), 'Tree', 'Files opens as a tree');
  assert.equal(await page.locator('aside[aria-label="Selected file"]').isVisible(), true, 'the tree has a selected-file panel');
  assert.equal(await treeFiles(), index.length, 'the tree lists every file once');
  await page.locator('#files-tree .rowbtn.fname').nth(1).click();
  assert.equal(await page.locator('#files-tree .grow.is-selected').count(), 1, 'picking a file selects its row');
  assert.match(await page.locator('aside[aria-label="Selected file"]').innerText(), /Complexity[^]*Changes, \d+ days[^]*Coverage[^]*Findings[^]*Review/);
  const folder = page.locator('#files-tree .grow.folder').first();
  await folder.locator('.rowbtn').click();
  assert.ok(await treeFiles() < index.length, 'closing a folder hides its files');

  await view('table');
  assert.equal(await page.locator('.seg a[aria-current="page"]').innerText(), 'Table');
  assert.equal(await tableRows(), index.length, 'the table lists every file');
  const actRow = page.locator(`#file-index-rows .grow[data-path="${acts[0].path}"]`);
  assert.equal(await actRow.locator('.pill.b-act').innerText(), '◆ Investigate', 'a shortlisted row shows the Act state');
  const high = actRow.locator('.meter .has-tip.s-act').first();
  assert.equal(await high.count(), 1, 'a high value takes the Act colour');
  await high.hover();
  const tip = high.locator('.tip');
  assert.equal(await tip.isVisible(), true, 'hovering a number reveals its explainer');
  assert.match(await tip.innerText(), /^Complexity: \d+/);
  await page.mouse.move(0, 0);
  assert.equal(await tip.isVisible(), false, 'the explainer hides again');
  const headers = (await page.locator('#all-files .ghead > *').allInnerTexts()).map(text => text.replace(/ [↑↓]$/, ''));
  assert.deepEqual([headers[0], headers[1], headers[2], headers[4], headers[5], headers[6]], ['File', 'Complexity', 'Coverage', 'High in', 'Findings', 'Status']);
  assert.match(headers[3], /^Changes, \d+ days$/, 'the changes column names the audit window');

  await page.locator('[data-file-state="act"]').click();
  assert.equal(await tableRows(), acts.length, 'the Act chip leaves only the files to act on');
  assert.deepEqual(await page.locator('#file-index-rows .pill').allInnerTexts(), acts.map(() => '◆ Investigate'));
  assert.match(await page.locator('main').innerText(), new RegExp(`Showing ${acts.length} of ${index.length}`));
  await page.locator('[data-file-state="all"]').click();

  const notRanked = index.filter(row => row.role !== 'source');
  assert.ok(notRanked.length > 0, 'the fixture has a test file');
  assert.match(await page.locator('[data-file-state="unranked"]').innerText().then(text => text.replace(/\s+/g, ' ')), new RegExp(`^○ Not ranked ${notRanked.length}$`), 'the Not ranked chip counts the test and support files');
  await page.locator('[data-file-state="unranked"]').click();
  assert.deepEqual(await page.locator('#file-index-rows .pill').allInnerTexts(), notRanked.map(() => '○ Not ranked'));
  await page.locator('[data-file-state="all"]').click();

  // Scope and Signal join search, state, review and the queue, and feed the saved queue the file page walks.
  const scope = page.getByLabel('Scope', { exact: true }), signal = page.getByLabel('Signal', { exact: true });
  assert.deepEqual(await scope.locator('option').allInnerTexts(), ['All files', 'Source', 'Tests', 'Support', 'Referenced']);
  const order = ['complexity', 'change', 'coverage', 'duplication', 'static', 'review'];
  const present = order.filter(family => index.some(row => row.signals.some(item => item.family === family)));
  assert.deepEqual(await signal.locator('option').allInnerTexts(), ['Any signal', ...present.map(family => family[0].toUpperCase() + family.slice(1))], 'one entry per signal family the report ranks');
  const count = () => page.locator('main').innerText().then(text => Number(/Showing (\d+) of/.exec(text)?.[1]));
  await scope.selectOption('test');
  assert.equal(await tableRows(), index.filter(row => row.role === 'test').length, 'Tests keeps the test files');
  assert.equal(await count(), index.filter(row => row.role === 'test').length, 'the count follows the scope');
  await scope.selectOption('all');
  const inComplexity = index.filter(row => row.highFamilies.includes('complexity'));
  assert.ok(inComplexity.length > 0 && inComplexity.length < index.length, 'the fixture has files inComplexity in complexity');
  await signal.selectOption('complexity');
  assert.deepEqual(await page.locator('#file-index-rows .grow').evaluateAll(list => list.map(row => /** @type {HTMLElement} */ (row).dataset.path).toSorted()), inComplexity.map(row => row.path).toSorted(), 'Signal keeps the files inComplexity in that family');
  await page.locator('#index-search').fill(inComplexity[0].path);
  assert.equal(await tableRows(), 1, 'the signal combines with search');
  await page.locator('#index-search').fill('');
  await scope.selectOption('test');
  assert.equal(await tableRows(), 0, 'and with the scope: no test file is inComplexity in complexity');
  assert.equal(await page.locator('#files-none').isVisible(), true);
  await scope.selectOption('source');
  await view('tree');
  assert.equal(await treeFiles(), inComplexity.length, 'the tree follows the same filters');
  await page.reload();
  assert.equal(await scope.inputValue(), 'source', 'Scope survives a reload');
  assert.equal(await signal.inputValue(), 'complexity', 'Signal survives a reload');
  await page.locator('#index-search').fill('zzz-no-such-file');
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  assert.equal(await scope.inputValue(), 'all');
  assert.equal(await signal.inputValue(), 'all');
  assert.equal(await treeFiles(), index.length, 'Clear filters resets both');
  await view('table');

  await page.locator('#index-search').fill('zzz-no-such-file');
  assert.equal(await page.locator('#files-none').isVisible(), true, 'a search with no match shows the empty state');
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  assert.equal(await page.locator('#files-none').isVisible(), false);
  assert.equal(await tableRows(), index.length, 'Clear filters restores every row');
  assert.equal(await page.locator('#index-search').inputValue(), '');

  // The heat grid is the whole-repo map, so it ignores the Files filters by design: a user who narrowed Files to one family still sees every source file there.
  await signal.selectOption('complexity');
  await page.getByRole('link', { name: 'Heat grid', exact: true }).click();
  assert.equal(new URL(page.url()).hash, '#hotspots', 'the Heat grid segment opens the Hotspots page');
  await page.locator('.heat .cell').first().waitFor();
  assert.equal(await page.locator('.heat .cell').count(), index.filter(row => row.role === 'source').length, 'the heat grid has one cell per source file');
  assert.equal(await page.locator('.heat .cell.c-act').count(), acts.length);

  await page.setViewportSize({ width: 390, height: 844 });
  for (const hash of ['#hotspots', '#files']) {
    await page.goto(url.split('#')[0] + hash);
    for (const name of hash === '#files' ? ['tree', 'table'] : [null]) {
      if (name) await view(name);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${hash} ${name ?? ''} does not scroll the page sideways at 390px`);
    }
  }
  await context.close();
}
