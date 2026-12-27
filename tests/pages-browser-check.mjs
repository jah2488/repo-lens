import assert from 'node:assert/strict';

const width = (/** @type {import('@playwright/test').Page} */ page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const open = async (/** @type {import('@playwright/test').Browser} */ browser, /** @type {string} */ url, hash = '', viewport = { width: 1440, height: 1000 }) => {
  const context = await browser.newContext({ colorScheme: 'dark', viewport });
  const page = await context.newPage();
  await page.goto(url.split('#')[0] + hash);
  await page.locator('main > *').first().waitFor();
  return { page, context };
};

/** Pass 1 fixes: pills carry their tint, headers never wrap, tree lists directories first. @param {import('@playwright/test').Browser} browser @param {string} url */
export async function checkFrameFixes(browser, url) {
  const { page, context } = await open(browser, url, '#overview');
  const tint = (/** @type {string} */ selector) => page.locator(selector).first().evaluate(node => getComputedStyle(node).backgroundColor);
  const token = (/** @type {string} */ name) => page.evaluate(name => { const probe = document.createElement('i'); probe.style.background = `var(${name})`; document.body.append(probe); const value = getComputedStyle(probe).backgroundColor; probe.remove(); return value; }, name);
  assert.equal(await tint('.pill.b-act'), await token('--red-soft'), 'an Act pill is tinted red');
  assert.equal(await tint('.pill.b-watch'), await token('--amber-soft'), 'a Watch pill is tinted gold');
  assert.equal(await tint('.pill.b-good'), await token('--green-soft'), 'a Good pill is tinted green');
  assert.equal(await tint('.side nav .pill.b-act'), await token('--red-soft'), 'the sidebar count pill is tinted');
  assert.match(await page.locator('.side nav .pill.b-act').first().getAttribute('class') || '', /\bnum\b/, 'a sidebar count is set as a number');
  for (const hash of ['#overview', '#hotspots']) {
    await page.goto(url.split('#')[0] + hash);
    await page.locator('.ghead').first().waitFor();
    // A wrapped label is two lines tall; one line, or a 24px sort button, is not.
    const heights = await page.locator('.ghead').evaluateAll(heads => heads.flatMap(head => Array.from(head.children, cell => cell.getBoundingClientRect().height)));
    assert.ok(heights.length > 0 && heights.every(height => height <= 26), `${hash} column headers stay on one line, got ${heights}`);
  }
  await page.goto(url.split('#')[0] + '#files');
  await page.locator('#files-tree .grow').first().waitFor();
  const first = await page.locator('#files-tree .grow').first().getAttribute('class');
  assert.match(first || '', /folder/, 'the tree lists directories before root-level files');
  await context.close();
}

/** The Review queue chip, its queue choices and the review-state filter. @param {import('@playwright/test').Browser} browser @param {string} url */
export async function checkReviewQueue(browser, url) {
  const { page, context } = await open(browser, url, '#files');
  /** @type {import('../scripts/insights.mts').FileInsight[]} */
  const index = JSON.parse(await page.locator('#file-index').textContent() || '[]');
  await page.locator('[data-files-view="table"]').click();
  const rows = page.locator('#file-index-rows .grow');
  assert.equal(await page.locator('#review-queue').isVisible(), false, 'the queue choices appear with the chip');
  await page.locator('[data-file-queue]').click();
  const choices = await page.locator('#review-queue option').allInnerTexts();
  assert.deepEqual(choices, ['High in a check, unreviewed or stale', 'Changed with missed lines', 'Recurring concerns']);
  assert.equal(await rows.count(), index.filter(row => row.highFamilies.length).length, 'the default queue is files high in a check and unreviewed');
  await page.locator('#review-queue').selectOption('changed-uncovered');
  assert.equal(await rows.count(), index.filter(row => (row.commits ?? 0) > 0 && (row.missed ?? 0) > 0).length, 'changed with missed lines');
  await page.locator('#review-queue').selectOption('recurring');
  assert.deepEqual(await rows.evaluateAll(list => list.map(row => row.dataset.path)).then(paths => paths.toSorted()), ['lib/mod-20.ts'], 'recurring concerns are the files a pattern cites');
  await page.locator('[data-file-queue]').click();
  assert.equal(await page.locator('#review-queue').isVisible(), false);
  const filter = page.getByLabel('Review filter', { exact: true });
  assert.deepEqual(await filter.locator('option').allInnerTexts(), ['All review states', 'Unreviewed', 'Stale review', 'Partially reviewed', 'Reviewed, no findings in scope', 'Findings noted']);
  await filter.selectOption('reviewed');
  assert.equal(await rows.count(), 0, 'no file is reviewed yet');
  await page.reload();
  assert.equal(await page.getByLabel('Review filter', { exact: true }).inputValue(), 'reviewed', 'the review filter survives a reload');
  await page.getByLabel('Review filter', { exact: true }).selectOption('unreviewed');
  assert.equal(await rows.count(), index.length);
  await context.close();
}

/** Hotspots By check: board vocabulary with the old behaviours. @param {import('@playwright/test').Browser} browser @param {string} url */
export async function checkByCheck(browser, url) {
  const { page, context } = await open(browser, url, '#hotspots');
  assert.equal(await page.locator('#by-check table, #by-check .tabs').count(), 0, 'By check keeps no legacy table or tab markup');
  assert.deepEqual(await page.locator('#by-check .seg button').allInnerTexts(), ['Cyclomatic', 'Cognitive', 'Flog TS', 'Churn', 'Folder activity', 'Edited together', 'Duplication', 'Flog / Flay', 'Static analysis']);
  const body = page.locator('#hotspot-content .grow');
  const first = await body.count();
  assert.ok(first > 1, 'cyclomatic rows are listed');
  const column = (/** @type {number} */ n) => body.locator(`[data-col="${n}"]`).evaluateAll(cells => cells.map(cell => Number(cell.textContent)));
  const header = page.locator('#by-check .ghead button').filter({ hasText: 'File churn' });
  await header.click();
  const churn = await column(3);
  assert.ok(new Set(churn).size > 10, 'the sorted column holds distinct values');
  assert.deepEqual(churn, churn.toSorted((a, b) => b - a), 'a header click sorts the rows, largest first');
  await header.click();
  assert.deepEqual(await column(3), churn.toSorted((a, b) => a - b), 'a second click reverses them');
  await page.getByLabel('Filter rows').fill('zzz-none');
  assert.equal(await body.count(), 0, 'the filter hides every row');
  await page.getByLabel('Filter rows').fill('');
  assert.equal(await body.count(), first);
  await page.getByRole('button', { name: 'Flog TS', exact: true }).click();
  assert.ok(await page.locator('#hotspot-content .flog-explain').count() > 0, 'Flog scores keep their explain buttons');
  assert.ok(await page.locator('#hotspot-content [data-source]').count() > 0, 'rows keep their source buttons');
  assert.ok(await page.locator('#by-check .grow').first().evaluate(node => node.getBoundingClientRect().height) <= 56, 'a two-line name row is as tall as the other cards');
  await page.getByRole('button', { name: 'Churn', exact: true }).click();
  const commits = page.locator('#hotspot-content .grow [data-col="1"]');
  assert.ok(await commits.count() > 1);
  const measuredCommits = (await commits.allInnerTexts()).filter(text => text.trim() !== '·').length;
  assert.ok(measuredCommits > 0 && measuredCommits < await commits.count(), 'the fixture has a file with no churn reading');
  assert.equal(await page.locator('#hotspot-content .grow [data-col="1"] .has-tip').count(), measuredCommits, 'every measured churn Commits number carries its explainer; a missing one is a dot');
  for (const direction of ['descending', 'ascending']) {
    await page.locator('#by-check .ghead button').filter({ hasText: 'Commits' }).click();
    assert.match(await body.last().innerText(), /index\.ts/, `a file with no churn sorts last, ${direction}`);
  }
  await page.getByRole('button', { name: 'Folder activity', exact: true }).click();
  assert.deepEqual((await body.first().getByRole('cell').allInnerTexts()).map(text => text.trim()), ['lib', '3', '1, 2']);
  await page.getByRole('button', { name: 'Edited together', exact: true }).click();
  assert.deepEqual(await body.first().locator('[data-source]').allTextContents(), ['lib/core/mod-01.ts', 'lib/mod-20.ts']);
  assert.equal(await body.first().getByRole('cell').last().innerText(), '3');
  await page.getByLabel('Filter rows').fill('mod-19');
  assert.equal(await body.count(), 1);
  assert.equal(await body.locator('[data-source]').count(), 2);
  await context.close();
}

/** @param {import('@playwright/test').Browser} browser @param {string} url */
export async function checkCoveragePage(browser, url) {
  const { page, context } = await open(browser, url, '#coverage');
  assert.equal(await page.locator('h1').innerText(), 'Coverage rose 7 points since the previous reading');
  assert.equal(await page.locator('#coverage-chart .kpi').innerText(), '45.0%', 'the current value is what the files carry');
  assert.match(await page.locator('#coverage-chart .pill').first().innerText(), /● Rising/);
  assert.match(await page.locator('#coverage-chart').innerText(), /\+7 pts/);
  const chart = page.locator('#coverage-chart svg[viewBox="0 0 960 300"]');
  assert.equal(await chart.count(), 1, 'the board plot is drawn at 960 by 300');
  assert.equal(await chart.locator('polyline').count() >= 2, true, 'the run line and a coloured overlay for the one segment that moved the other way');
  assert.ok(await chart.locator('polyline[style*="act-f"], polyline[style*="--red"]').count() >= 1, 'a falling segment is drawn in the Act colour');
  assert.match(await chart.evaluate(node => node.textContent || ''), /2 back[^]*1 back[^]*Latest/);
  const label = chart.locator('text', { hasText: '45.0%' });
  assert.equal(await label.count(), 1, 'the bold last label is the value the files carry');
  assert.equal(await label.evaluate(node => getComputedStyle(node).fontWeight), '700');
  assert.doesNotMatch(await chart.evaluate(node => node.textContent || ''), /55\.0%/, 'a trend point that disagrees with the files is never printed as the current value');
  const types = page.locator('#test-types');
  assert.deepEqual(await types.locator('.grow > span:first-child').allInnerTexts(), ['unit', 'browser', 'Mutation']);
  assert.match(await types.locator('.grow').last().innerText(), /Unmeasured/, 'mutation says unmeasured when no file has a reading');
  const bars = page.locator('#findings-audits svg rect');
  assert.equal(await bars.count(), 2, 'one bar per audit with a review, none for the audit without');
  assert.match(await page.locator('#findings-audits svg').evaluate(node => node.textContent || ''), /No review/, 'the audit without a review is labelled, not drawn as zero');
  assert.match(await page.locator('#findings-audits').innerText(), /◆ High[^]*2 open in the latest audit/, 'the card names the latest audit by its open count and worst severity');
  await page.getByLabel('Search files').fill('mod-0');
  const missed = await page.locator('#file-rows .grow [data-col="3"]').allInnerTexts();
  assert.ok(missed.length > 0 && missed.length < 20, 'search narrows the per-file table');
  for (const col of [3, 4]) {
    const cells = page.locator(`#file-rows .grow [data-col="${col}"]`);
    const measured = (await cells.allInnerTexts()).filter(text => text.trim() !== '·').length;
    assert.ok(measured > 0, `the fixture has a measured number in column ${col}`);
    assert.equal(await page.locator(`#file-rows .grow [data-col="${col}"] .has-tip`).count(), measured, `every measured Missed lines and Commits number carries its explainer (column ${col}); a missing one is a dot`);
  }
  await page.locator('#file-sort').selectOption('churn');
  const commits = await page.locator('#file-rows .grow [data-col="4"]').evaluateAll(cells => cells.map(cell => Number(cell.textContent)).filter(Number.isFinite));
  assert.deepEqual(commits, commits.toSorted((a, b) => b - a), 'the per-file table keeps its requested sort');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await width(page), true, 'Coverage does not scroll the page sideways at 390px');
  await context.close();
}

/** The latest audit has no coverage reading but the files do: KPI, pill, headline and the bold chart label describe the same two readings (45 now, 50 before). @param {import('@playwright/test').Browser} browser @param {string} url */
export async function checkCoverageLatestUnread(browser, url) {
  const { page, context } = await open(browser, url, '#coverage');
  assert.equal(await page.locator('h1').innerText(), 'Coverage fell 5 points since the previous reading');
  assert.equal(await page.locator('#coverage-chart .kpi').innerText(), '45.0%');
  assert.match(await page.locator('#coverage-chart .pill').first().innerText(), /Falling/);
  assert.match(await page.locator('#coverage-chart').innerText(), /−5 pts|-5 pts/);
  const chart = page.locator('#coverage-chart svg[viewBox="0 0 960 300"]');
  const label = chart.locator('text', { hasText: '45.0%' });
  assert.equal(await label.count(), 1, 'the bold last label is the current value');
  assert.equal(await label.evaluate(node => getComputedStyle(node).fontWeight), '700');
  assert.match(await chart.evaluate(node => node.textContent || ''), /45\.0%[^]*2 back[^]*1 back[^]*Latest/, 'the unread audit is the last mark and it carries the current value, with the earlier audits labelled by distance');
  await context.close();
}

/** A report with no history: the chart areas say what is missing and nothing is drawn. @param {import('@playwright/test').Browser} browser @param {string} url */
export async function checkCoverageEmpty(browser, url) {
  const { page, context } = await open(browser, url, '#coverage');
  assert.equal(await page.locator('#coverage-chart svg[viewBox="0 0 960 300"]').count(), 0, 'one audit draws no line');
  assert.match(await page.locator('#coverage-chart').innerText(), /One audit is on record/);
  assert.match(await page.locator('#findings-audits').innerText(), /One audit is on record, so there is nothing to compare yet\./);
  assert.equal(await page.locator('#coverage-files').count(), 1, 'the per-file table is still there');
  await context.close();
}

/** @param {import('@playwright/test').Browser} browser @param {string} url */
export async function checkFindingsPage(browser, url) {
  const { page, context } = await open(browser, url, '#principles');
  assert.deepEqual(await page.locator('.seg a').allInnerTexts(), ['Principles', 'Patterns']);
  assert.equal(await page.locator('.seg a[aria-current="page"]').innerText(), 'Principles');
  assert.deepEqual(await page.locator('.tile .eyebrow').allTextContents(), ['High', 'Medium', 'Low', 'Resolved']);
  assert.deepEqual(await page.locator('.tile .pill').allInnerTexts(), ['◆ High', '▲ Watch', '○ None', '● Good']);
  const color = (/** @type {number} */ n) => page.locator('.tile').nth(n).locator('.kpi').evaluate(node => getComputedStyle(node).color);
  assert.notEqual(await color(2), await color(0), 'a zero count shows the muted number');
  assert.deepEqual(await page.locator('#finding-chips .chip').allInnerTexts().then(list => list.map(text => text.replace(/\s+/g, ' '))), ['Open 2', '◆ High 1', '▲ Medium 1', '○ Low 0', '● Resolved 1', '○ No longer reported 1']);
  assert.match(await page.locator('.tile').nth(3).innerText(), /1 no longer reported/, 'the Resolved tile counts the rest on a second line');
  const blocks = page.locator('.fblock');
  assert.equal(await blocks.count(), 2);
  assert.match(await blocks.first().innerText(), /◆ High[^]*P1 · fp_000000000001[^]*Fixture high concern[^]*Evidence[^]*lib\/mod-20\.ts:1[^]*Create task[^]*Open source/i);
  assert.equal(await blocks.first().locator('.sev-high').count(), 1, 'a high finding takes the heaviest title');
  await blocks.first().locator('summary').click();
  assert.match(await blocks.first().innerText(), /Synthetic\.[^]*Possible\.[^]*Probe\.[^]*Fixture only\.[^]*None\./, 'the block keeps observation, consequence, correction, counterevidence and verification');
  await page.locator('#finding-chips [data-finding-filter="medium"]').click();
  assert.equal(await blocks.count(), 1);
  assert.equal(await page.locator('#cleared').isVisible(), false, 'a severity filter hides the resolved card');
  for (const chip of ['resolved', 'unreported']) {
    await page.locator(`#finding-chips [data-finding-filter="${chip}"]`).click();
    assert.equal(await blocks.count(), 0, 'the Resolved and No longer reported chips list no open finding');
    const card = await page.locator('#cleared').innerText();
    if (chip === 'resolved') {
      assert.match(card, /● Resolved[^]*D9 · fp_0000000000aa[^]*Old concern[^]*Extracted the parser\./);
      assert.doesNotMatch(card, /D8|Vanished concern|No longer reported/, 'the Resolved chip shows only the Resolved group');
    } else {
      assert.match(card, /○ No longer reported[^]*D8 · fp_0000000000bb[^]*Vanished concern/);
      assert.doesNotMatch(card, /D9|Old concern|Extracted the parser/, 'the No longer reported chip shows only that group');
    }
  }
  await page.locator('#finding-chips [data-finding-filter="open"]').click();
  const both = await page.locator('#cleared').innerText();
  assert.match(both, /D9[^]*D8/, 'the Open view keeps both groups under their own labels');
  await page.locator('#finding-chips [data-finding-filter="unreported"]').click();
  await page.reload();
  assert.equal(await page.locator('#finding-chips [aria-pressed="true"]').innerText().then(text => text.replace(/\s+/g, ' ')), '○ No longer reported 1', 'the chosen chip survives a reload');
  await page.locator('#finding-chips [data-finding-filter="open"]').click();
  await blocks.first().locator('[data-task-finding]').click();
  assert.equal(await page.locator('#task-dialog').isVisible(), true, 'Create task opens the task editor');
  await page.keyboard.press('Escape');
  await page.goto(url.split('#')[0] + '#principles?finding=fp_000000000002');
  assert.equal(await page.locator('.fblock[data-fingerprint="fp_000000000002"] details').evaluate(node => /** @type {HTMLDetailsElement} */ (node).open), true, 'a finding link opens its detail');
  await page.goto(url.split('#')[0] + '#patterns');
  assert.equal(await page.locator('.seg a[aria-current="page"]').innerText(), 'Patterns');
  assert.equal(await page.locator('.fblock').count(), 1);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await width(page), true, 'Findings does not scroll the page sideways at 390px');
  await context.close();
}

/** A report with no review or history. @param {import('@playwright/test').Browser} browser @param {string} url */
export async function checkFindingsEmpty(browser, url) {
  const { page, context } = await open(browser, url, '#principles');
  assert.match(await page.locator('main').innerText(), /has not supplied a review/);
  await context.close();
}

/** @param {import('@playwright/test').Browser} browser @param {string} url */
export async function checkFindingsNoTrend(browser, url) {
  const { page, context } = await open(browser, url, '#principles');
  const resolved = page.locator('.tile').nth(3);
  assert.match(await resolved.innerText(), /○ Unmeasured/);
  assert.equal(await resolved.locator('.kpi').innerText(), '·');
  await context.close();
}

/** @param {import('@playwright/test').Browser} browser @param {string} url @param {string} path */
export async function checkFilePage(browser, url, path) {
  const { page, context } = await open(browser, url, '#file/' + encodeURIComponent(path));
  const dir = path.split('/').slice(0, -1);
  assert.match(await page.locator('.crumb').innerText(), new RegExp(`Files[^]*${dir.at(-1)}[^]*abc123`));
  assert.equal(await page.locator('h1').innerText(), path.split('/').at(-1));
  assert.equal(await page.locator('h1').evaluate(node => getComputedStyle(node).fontSize), '24px');
  assert.match(await page.locator('h1 + .pill, .head .pill').first().innerText(), /◆ Investigate/);
  const lines = page.locator('#file-code .ln');
  assert.ok(await lines.count() > 3, 'the whole file is listed');
  assert.ok(await page.locator('#file-code .ln.miss').count() > 0 && await page.locator('#file-code .ln.run').count() > 0, 'lines are run or missed');
  assert.match(await page.locator('#file-code .ln.miss .hit').first().innerText(), /◆/);
  assert.match(await page.locator('#file-code .ln.run .hit').first().innerText(), /^\d+x$/);
  assert.equal(await page.locator('#file-code .ln').first().evaluate(node => getComputedStyle(node).whiteSpace), 'pre', 'long lines never wrap');
  await page.getByRole('button', { name: 'Next uncovered line', exact: true }).click();
  const focused = await page.evaluate(() => document.activeElement?.closest('.ln')?.getAttribute('data-line') ?? document.activeElement?.getAttribute('data-line'));
  assert.equal(focused, await page.locator('#file-code .ln.miss').first().getAttribute('data-line'), 'the button moves focus to the first uncovered line');
  assert.match(await page.locator('#file-aside .tile').first().innerText(), /PEAK COMPLEXITY[^]*rank \d+ of \d+/i);
  assert.ok(await page.locator('#file-aside .strip i').count() > 0, 'the rank strip is drawn');
  assert.match(await page.locator('#file-aside').innerText(), /Other signals[^]*Coverage[^]*Changes, \d+ days[^]*Uncovered lines\s+\d+[^]*High families\s+\d+\s+[a-z, ]+\s+Findings[^]*Role[^]*Cognitive[^]*Flog TS[^]*Clones[^]*Diagnostics[^]*Tests[^]*Agent lines[^]*Review/);
  for (const label of ['Uncovered lines', 'Findings', 'Cognitive', 'Flog TS', 'Clones', 'Diagnostics']) {
    const row = page.locator('#file-aside .meter').filter({ has: page.locator('.sub', { hasText: new RegExp(`^${label}$`) }) });
    assert.equal(await row.locator('.has-tip').count(), 1, `${label} carries its explainer`);
    await row.locator('.has-tip').focus();
    assert.equal(await row.locator('.tip').isVisible(), true, `${label} explainer is reachable by keyboard`);
  }
  assert.match(await page.locator('#file-aside .meter').filter({ hasText: 'Agent lines' }).innerText(), /Agent lines\s+·/, 'a report with no line attribution leaves Agent lines unmeasured');
  assert.equal(await page.locator('#file-aside').getByText('Ruby Flog peak').count(), 0, 'a report with no Ruby metrics shows no Ruby row');
  assert.equal(await page.locator('[data-task-file]').count(), 1, 'one Create file task button');
  assert.equal(await page.getByRole('heading', { name: 'Function measurements', exact: true }).count(), 1, 'the existing sections follow');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await width(page), true, 'the file page does not scroll sideways at 390px');
  await context.close();
}

/** Without a review the findings count is no reading: a source file with nothing else is Unmeasured, and test files are Not ranked. @param {import('@playwright/test').Browser} browser @param {string} url */
export async function checkNoReviewStates(browser, url) {
  const { page, context } = await open(browser, url, '#files');
  /** @type {import('../scripts/insights.mts').FileInsight[]} */
  const index = JSON.parse(await page.locator('#file-index').textContent() || '[]');
  const bare = index.filter(row => row.role === 'source' && row.signals.every(item => item.key === 'findings'));
  assert.ok(bare.length > 0, 'the fixture has a source file with no reading but the findings count');
  const chip = (/** @type {string} */ state) => page.locator(`[data-file-state="${state}"]`).innerText().then(text => text.replace(/\s+/g, ' '));
  assert.equal(await chip('none'), `○ Unmeasured ${bare.length}`, 'a source file with only the placeholder count is Unmeasured');
  assert.equal(await chip('unranked'), `○ Not ranked ${index.filter(row => row.role !== 'source').length}`);
  assert.equal(await chip('good'), `● Good ${index.filter(row => row.role === 'source' && !bare.includes(row) && !row.shortlisted && !row.highFamilies.length).length}`, 'Good needs a real reading');
  await page.goto(url.split('#')[0] + '#overview');
  const shortlist = page.locator('.tile').first();
  assert.match(await shortlist.innerText(), new RegExp(`${bare.length} unmeasured[^]*${index.filter(row => row.role !== 'source').length} not ranked`));
  await context.close();
}

/** A file with no coverage reading hides the jump and the score card needs a Flog reading. @param {import('@playwright/test').Browser} browser @param {string} url @param {string} path */
export async function checkFilePageGaps(browser, url, path) {
  const { page, context } = await open(browser, url, '#file/' + encodeURIComponent(path));
  assert.equal(await page.getByRole('button', { name: 'Next uncovered line', exact: true }).count(), 0, 'no coverage reading, no jump');
  assert.equal(await page.locator('#file-aside').getByText('What adds to the Flog TS score').count(), 0, 'no Flog reading, no score card');
  assert.equal(await page.locator('#file-code .ln.run, #file-code .ln.miss').count(), 0, 'no line is claimed run or missed');
  const code = await page.locator('#file-code').boundingBox();
  assert.ok(code && code.height > 20 && code.y > 0, 'unmeasured lines still take their place in the page');
  await context.close();
}

/** The score card appears for a file with a Flog reading. @param {import('@playwright/test').Browser} browser @param {string} url @param {string} path */
export async function checkScoreCard(browser, url, path) {
  const { page, context } = await open(browser, url, '#file/' + encodeURIComponent(path));
  const card = page.locator('#file-aside .card').filter({ has: page.getByRole('heading', { name: 'What adds to the Flog TS score' }) });
  assert.deepEqual(await card.locator('.grow > span:first-child').allInnerTexts(), ['Branches', 'Calls', 'Assignments']);
  assert.match(await card.innerText(), /Largest contributions in run/, 'the card names the function that owns the score');
  const fills = await card.locator('.track i').evaluateAll(list => list.map(bar => getComputedStyle(bar).backgroundColor));
  assert.equal(fills.length, 3);
  assert.equal(new Set(fills).size, 1, 'bars share one fill, because their length already carries the comparison');
  await context.close();
}

/** Folding a folder must not shrink the review queue the file page walks. @param {import('@playwright/test').Browser} browser @param {string} url */
export async function checkQueueSurvivesFolding(browser, url) {
  const { page, context } = await open(browser, url, '#files');
  await page.locator('[data-toggle="lib"]').click();
  await page.locator('[data-toggle="test"]').click();
  assert.equal(await page.locator('[data-pick]').count(), 1, 'only the root file is left in the folded tree');
  await page.getByRole('link', { name: 'Open source' }).click();
  await page.getByRole('navigation', { name: 'Review queue' }).waitFor();
  assert.equal(await page.getByRole('link', { name: 'Next file' }).count(), 1, 'the file page still walks the filtered list, folded rows included');
  await context.close();
}

/** A finding link lands on a page that shows the finding, whatever severity chip was saved. @param {import('@playwright/test').Browser} browser @param {string} url */
export async function checkFindingsDeepLink(browser, url) {
  const { page, context } = await open(browser, url, '#principles');
  await page.locator('#finding-chips [data-finding-filter="high"]').click();
  assert.equal(await page.locator('.fblock').count(), 1);
  await page.goto(url.split('#')[0] + '#principles?finding=fp_000000000002');
  const block = page.locator('.fblock[data-fingerprint="fp_000000000002"]');
  await block.waitFor({ state: 'visible' });
  assert.equal(await page.locator('#finding-chips [aria-pressed="true"]').innerText().then(text => text.replace(/\s+/g, ' ')), 'Open 2', 'the Open set is showing');
  assert.equal(await block.locator('details').evaluate(node => /** @type {HTMLDetailsElement} */ (node).open), true);
  await page.locator('#finding-chips [data-finding-filter="high"]').click();
  assert.equal(await page.locator('.fblock').count(), 1, 'a chip pressed after the link filters again');
  assert.equal(await page.locator('.fblock[data-fingerprint="fp_000000000001"]').count(), 1);
  await page.locator('#finding-chips [data-finding-filter="open"]').click();
  await context.close();
}

/** Controls that re-render their region hand focus back, and the grids read as tables. @param {import('@playwright/test').Browser} browser @param {string} url */
export async function checkKeyboard(browser, url) {
  const { page, context } = await open(browser, url, '#files');
  const focused = (/** @type {string} */ attribute) => page.evaluate(name => document.activeElement?.getAttribute(name) ?? document.activeElement?.tagName, attribute);
  const press = async (/** @type {string} */ selector) => { await page.locator(selector).focus(); await page.keyboard.press('Enter'); };
  await press('[data-file-state="act"]');
  assert.equal(await focused('data-file-state'), 'act', 'a state chip keeps focus');
  await press('[data-file-state="all"]');
  await press('[data-toggle="lib"]');
  assert.equal(await focused('data-toggle'), 'lib', 'a folder toggle keeps focus');
  await press('[data-toggle="lib"]');
  const pick = await page.locator('[data-pick]').first().getAttribute('data-pick');
  await press(`[data-pick="${pick}"]`);
  assert.equal(await focused('data-pick'), pick, 'picking a file keeps focus');
  assert.equal(await page.locator('[aria-current="true"]').count(), 1, 'the selected tree row announces itself');
  await page.locator('[data-files-view="table"]').click();
  assert.equal(await page.getByRole('table').count(), 1, 'the grid is a table');
  const headers = page.getByRole('columnheader');
  assert.equal(await headers.count(), 7);
  const index = JSON.parse(await page.locator('#file-index').textContent() || '[]');
  assert.equal(await page.getByRole('row').count(), index.length + 1, 'a header row and one row per file');
  assert.equal(await page.getByRole('cell').count(), index.length * 7, 'seven cells per file row');
  assert.equal(await headers.filter({ hasText: 'Status' }).getAttribute('aria-sort'), 'descending', 'the sorted header says so');
  await press('[data-sort-key="complexity"]');
  assert.equal(await focused('data-sort-key'), 'complexity', 'a sort header keeps focus');
  assert.equal(await headers.filter({ hasText: 'Complexity' }).getAttribute('aria-sort'), 'descending', 'the new sort is announced');
  assert.equal(await headers.filter({ hasText: 'Status' }).getAttribute('aria-sort'), null, 'only the sorted header carries it');
  assert.equal(await page.locator('#file-index-rows .grow [role="cell"]:nth-child(6) .has-tip').count(), index.length, 'every Findings number carries its explainer');
  assert.match(await page.locator('#files-body').innerText(), /Green is measured and not high[^]*gold[^]*top tenth[^]*red[^]*shortlist/i, 'the footnote names all three colours');
  const number = page.locator('#file-index-rows .has-tip').first();
  await number.focus();
  assert.equal(await number.locator('.tip').isVisible(), true, 'an explainer is reachable by keyboard');
  await page.goto(url.split('#')[0] + '#principles');
  await press('#finding-chips [data-finding-filter="medium"]');
  assert.equal(await focused('data-finding-filter'), 'medium', 'a finding chip keeps focus');
  await context.close();
}

/** A report with no trend: no tile or page calls it the first audit, and the changes window ends where churn ended. @param {import('@playwright/test').Browser} browser @param {string} url */
export async function checkNoHistory(browser, url) {
  const { page, context } = await open(browser, url, '#overview');
  const tiles = page.locator('.tile');
  assert.match(await tiles.nth(3).innerText(), /No history[^]*45\.0%/);
  assert.doesNotMatch(await page.locator('main').innerText(), /First audit|first audit|One audit is on record/);
  assert.match(await tiles.nth(2).innerText(), /no earlier audits[^]*fresh audit adds/i);
  assert.match(await page.locator('#look-first .ghead').innerText(), /Changes, 30 days/, 'the window is the churn window, not the render time');
  await page.goto(url.split('#')[0] + '#coverage');
  assert.equal(await page.locator('h1').innerText(), 'Coverage is 45.0%, with no audit history');
  assert.match(await page.locator('#coverage-chart').innerText(), /45\.0%[^]*no earlier audits[^]*fresh audit adds/i);
  assert.match(await page.locator('#findings-audits').innerText(), /no earlier audits/i);
  await context.close();
}

/** More than fifty rows in a check: the worst fifty show, sorting and search reach the whole set, and Show all reveals the rest. @param {import('@playwright/test').Browser} browser @param {string} url */
export async function checkByCheckCap(browser, url) {
  const { page, context } = await open(browser, url, '#hotspots');
  const rows = page.locator('#hotspot-content .grow');
  assert.equal(await rows.count(), 50, 'the worst fifty rows show');
  assert.match(await page.locator('#hotspot-content').innerText(), /Showing 50 of 60/);
  const complexity = () => rows.locator('[data-col="1"]').evaluateAll(cells => cells.map(cell => Number(cell.textContent)));
  const worst = await complexity();
  assert.deepEqual(worst, worst.toSorted((a, b) => b - a), 'the fifty are the worst, largest first');
  assert.equal(Math.min(...worst), 11, 'the ten mildest rows are the ones left out');
  const header = page.locator('#by-check .ghead button').filter({ hasText: 'Cyclomatic' });
  await header.click();
  await header.click();
  assert.equal(Math.min(...await complexity()), 1, 'sorting ascending reaches rows outside the first fifty');
  await page.getByLabel('Filter rows').fill('mod-60');
  assert.equal(await rows.count(), 1, 'search reaches rows outside the first fifty');
  assert.match(await page.locator('#hotspot-content').innerText(), /Showing 1 of 1/);
  assert.equal(await page.getByRole('button', { name: /^Show all/ }).count(), 0, 'nothing is hidden, so no button');
  await page.getByLabel('Filter rows').fill('');
  await page.getByRole('button', { name: 'Show all 60', exact: true }).click();
  assert.equal(await rows.count(), 60, 'Show all reveals every row');
  assert.match(await page.locator('#hotspot-content').innerText(), /Showing 60 of 60/);
  await context.close();
}

/** A folder toggle does nothing while a filter is on, so clearing the filter does not find a folder closed behind it. @param {import('@playwright/test').Browser} browser @param {string} url */
export async function checkToggleWhileFiltering(browser, url) {
  const { page, context } = await open(browser, url, '#files');
  const files = () => page.locator('#files-tree .grow:not(.folder)').count();
  const all = await files();
  await page.locator('#index-search').fill('mod-');
  const filtered = await files();
  await page.locator('[data-toggle="lib"]').click();
  assert.equal(await files(), filtered, 'a toggle while searching changes nothing');
  await page.locator('#index-search').fill('');
  assert.equal(await files(), all, 'clearing the search finds the folder as it was');
  await context.close();
}

/** Legacy cards take the board card radius and border, and every route sits in the 16px column. @param {import('@playwright/test').Browser} browser @param {string} url */
export async function checkLegacyFrame(browser, url) {
  const { page, context } = await open(browser, url, '#evidence');
  const token = (/** @type {string} */ name) => page.evaluate(name => { const probe = document.createElement('i'); probe.style.borderTop = `1px solid var(${name})`; document.body.append(probe); const value = getComputedStyle(probe).borderTopColor; probe.remove(); return value; }, name);
  const line = await token('--line');
  const routes = { '#evidence': ['.evidence-block'], '#principles': ['.checklist'], '#file/lib%2Fmod-20.ts': ['.table-wrap', '.ranking-details'] };
  for (const [hash, selectors] of Object.entries(routes)) {
    await page.goto(url.split('#')[0] + hash);
    await page.locator('main > *').first().waitFor();
    for (const selector of selectors) {
      const style = await page.locator(selector).first().evaluate(node => { const { borderTopLeftRadius, borderTopColor } = getComputedStyle(node); return { borderTopLeftRadius, borderTopColor }; });
      assert.equal(style.borderTopLeftRadius, '12px', `${selector} on ${hash} takes the card radius`);
      assert.notEqual(style.borderTopColor, line, `${selector} on ${hash} drops the old border`);
    }
  }
  for (const hash of ['#tour', '#map', '#changes', '#conventions', '#dead-code']) {
    await page.goto(url.split('#')[0] + hash);
    await page.locator('main > *').first().waitFor();
    assert.equal(await page.locator('main > .stack').count(), 1, `${hash} sits in the page column`);
    assert.equal(await page.locator('main > .stack').evaluate(node => getComputedStyle(node).rowGap), '16px', `${hash} gets the 16px gap`);
  }
  await context.close();
}
