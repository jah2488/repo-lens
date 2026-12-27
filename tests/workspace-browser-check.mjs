import assert from 'node:assert/strict';

/** @param {import('@playwright/test').Page} page */
async function resetWorkspace(page) {
  // The report saves navigation state on pagehide, so clear storage after that save.
  await page.evaluate(() => window.addEventListener('pagehide', () => localStorage.clear(), { once: true }));
  await page.reload();
}

/** @param {import('@playwright/test').Page} page @param {string} url */
export async function checkWorkspace(page, url) {
  await page.goto(url + '#files');
  await resetWorkspace(page);
  await page.locator('[data-files-view="table"]').click();
  const rows = page.locator('#file-index-rows .grow');
  const queue = page.locator('[data-file-queue]');
  const queued = Number(await queue.locator('.num').innerText());
  await queue.click();
  assert.equal(await rows.count(), queued, 'the Review queue chip leaves the files high in a check that are not yet reviewed');
  await queue.click();
  await page.getByLabel('Search files').fill('lib/');
  await page.locator('[data-sort-key="changes"]').click();
  const paths = await rows.evaluateAll(rows => rows.map(row => row.dataset.path));
  assert.deepEqual(paths, ['lib/a.ts', 'lib/b.ts'], 'Commits sorts the filtered fixture from most to least');
  await rows.first().locator('a[data-file]').click();
  await page.getByLabel('Rules inspected').fill('Error handling');
  await page.getByLabel('Review notes').fill('Traced callers and checked the error contract.');
  await page.reload();
  assert.equal(await page.getByLabel('Review notes').inputValue(), 'Traced callers and checked the error contract.');
  await page.getByRole('button', { name: 'Record review', exact: true }).click();
  await page.locator('#review-receipts summary').first().click();
  assert.match(await page.locator('#review-receipts').innerText(), /Error handling/);
  assert.match(await page.locator('#review-status').innerText(), /Reviewed, no findings in scope/);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download reviews', exact: true }).click();
  assert.equal((await download).suggestedFilename(), 'repo-lens-reviews.json');
  await page.getByRole('link', { name: 'Next file', exact: true }).click();
  assert.equal(decodeURIComponent(new URL(page.url()).hash), '#file/' + paths[1]);
  await page.getByRole('link', { name: 'Back to files', exact: true }).click();
  assert.equal(await page.getByLabel('Search files').inputValue(), 'lib/');
  assert.deepEqual(await rows.evaluateAll(rows => rows.map(row => row.dataset.path)), paths);
  const reviewFilter = page.getByLabel('Review filter');
  await reviewFilter.selectOption('unreviewed');
  assert.deepEqual(await rows.evaluateAll(rows => rows.map(row => row.dataset.path)), [paths[1]], 'the Unreviewed filter drops the file whose review was just recorded');
  await reviewFilter.selectOption('reviewed');
  assert.deepEqual(await rows.evaluateAll(rows => rows.map(row => row.dataset.path)), [paths[0]], 'the Reviewed filter keeps only that file');
  await reviewFilter.selectOption('all');
  assert.deepEqual(await rows.evaluateAll(rows => rows.map(row => row.dataset.path)), paths);
  await page.locator('[data-files-view="tree"]').click();
  const aside = page.locator('aside[aria-label="Selected file"]');
  await page.locator(`#files-tree [data-pick="${paths[0]}"]`).click();
  assert.match(await aside.innerText(), /Review\s*Reviewed, no findings in scope/, 'the selected-file panel shows the recorded review');
  await page.locator(`#files-tree [data-pick="${paths[1]}"]`).click();
  assert.match(await aside.innerText(), /Review\s*Unreviewed/);
  await page.reload();
  assert.match(await aside.innerText(), /Review\s*Unreviewed/, 'the selection and view survive a reload');
  await page.locator('[data-files-view="table"]').click();
  await rows.first().locator('a[data-file]').click();
  await page.getByRole('button', { name: 'View source', exact: true }).click();
  await page.getByRole('button', { name: 'Line 2', exact: true }).click();
  const sourceUrl = page.url();
  await page.reload();
  assert.equal(await page.locator('#source-dialog').evaluate(dialog => dialog.hasAttribute('open')), true);
  assert.equal(await page.locator('#source-code .selected').getAttribute('data-line'), '2');
  assert.equal(page.url(), sourceUrl);
  await page.locator('#close-source').click();
  await page.locator('#file-section-1 button[data-end]').first().click();
  const range = new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('end');
  assert.equal(range, '3');
  await page.reload();
  assert.match(await page.locator('#source-meta').innerText(), /selected range 1–3/);
  await page.locator('#close-source').click();
  return { passed: true, checks: ['review scope', 'draft restore', 'filtered sorted roundtrip', 'next file', 'review filter', 'source permalink'] };
}

/** @param {import('@playwright/test').Page} page @param {string} url */
export async function checkWorkspaceRecovery(page, url) {
  await page.goto(url + '#file/lib%2Fa.ts');
  await page.evaluate(() => window.addEventListener('pagehide', () => {
    localStorage.clear();
    const report = JSON.parse(document.getElementById('report-data')?.textContent || '{}');
    localStorage.setItem('repo-lens-reviews:' + report.root, '{broken');
    localStorage.setItem('repo-lens-view:' + report.root + ':' + report.sourceDigest, 'null');
  }, { once: true }));
  await page.reload();
  await page.getByLabel('Rules inspected').fill('Intent');
  await page.getByLabel('Review notes').fill('Recover without deleting unreadable data.');
  await page.getByRole('button', { name: 'Record review', exact: true }).click();
  const original = await page.evaluate(() => {
    const report = JSON.parse(document.getElementById('report-data')?.textContent || '{}');
    return localStorage.getItem('repo-lens-reviews:' + report.root);
  });
  assert.equal(original, '{broken');
  await page.reload();
  assert.equal(await page.locator('#review-receipts details').count(), 1, 'Valid saved records survive an unreadable neighboring batch');
  await page.getByRole('link', { name: 'Back to files', exact: true }).click();
  await page.locator('#files-tree').waitFor();
  assert.equal(await page.locator('#files-tree').count(), 1);
  return { passed: true, check: 'unreadable ledger preserved and navigation recovered' };
}

/** @param {import('@playwright/test').Page} page @param {string} url */
export async function checkWorkspaceImport(page, url) {
  await page.goto(url + '#file/lib%2Fa.ts');
  await resetWorkspace(page);
  // File input change uses the same browser File API as selecting a JSON download.
  await page.evaluate(() => {
    const report = JSON.parse(document.getElementById('report-data')?.textContent || '{}');
    const receipt = { version: 1, root: report.root, records: [{ path: 'lib/a.ts', sha256: 'old-source', commit: 'old', sourceDigest: 'old', start: 1, end: 3, rules: 'Intent', notes: 'Earlier source review', outcome: 'no-findings', recordedAt: '2026-11-01T00:00:00Z' }] };
    receipt.records.push({ ...receipt.records[0] });
    const transfer = new DataTransfer(); transfer.items.add(new File([JSON.stringify(receipt)], 'review.json', { type: 'application/json' }));
    const input = /** @type {HTMLInputElement} */ (document.getElementById('import-reviews'));
    input.files = transfer.files; input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.getByText('Reviews imported. Changed source remains stale.', { exact: true }).waitFor();
  assert.equal(await page.locator('#review-receipts details').count(), 1, 'duplicate records in one import must deduplicate immediately');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download reviews', exact: true }).click();
  const stream = await (await download).createReadStream();
  let json = '';
  for await (const chunk of stream) json += chunk.toString('utf8');
  assert.equal(JSON.parse(json).records.length, 1, 'download must contain one unique receipt before reload');
  assert.equal(await page.locator('#review-status').innerText(), 'Stale review');
  await page.reload();
  assert.equal(await page.locator('#review-receipts details').count(), 1);
  assert.equal(await page.locator('#review-status').innerText(), 'Stale review');
  return { passed: true, check: 'imported source mismatch remains stale after reload' };
}

/** @param {import('@playwright/test').Page} page @param {string} url */
export async function checkWorkspaceViewport(page, url) {
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.goto(url + '#files');
  await resetWorkspace(page);
  await page.locator('[data-files-view="table"]').click();
  await page.locator('[data-sort-key="changes"]').click();
  const scroller = page.locator('#all-files .scrolly');
  const position = () => scroller.evaluate(node => ({ top: node.scrollTop, left: node.scrollLeft }));
  await page.locator('#file-index-rows .grow').nth(50).scrollIntoViewIfNeeded();
  await scroller.evaluate(node => { node.scrollLeft = 150; });
  const before = await position();
  assert.ok(before.top && before.top > 0 && before.left && before.left > 0, 'fixture overflows both axes');
  // The scrolled table's link is activated without moving its viewport.
  await page.locator('#file-index-rows .grow').nth(50).getByRole('link').evaluate(link => /** @type {HTMLAnchorElement} */ (link).click());
  await page.getByRole('link', { name: 'Back to files', exact: true }).click();
  assert.deepEqual(await position(), before, 'file roundtrip preserves table scroll on both axes');
  await page.reload();
  assert.deepEqual(await position(), before, 'reload restores the saved table viewport');
  return { passed: true, before, after: await position() };
}

/** @param {import('@playwright/test').Page} page @param {string} url */
export async function checkWorkspaceTabs(page, url) {
  await page.goto(url + '#file/lib%2Fa.ts');
  await resetWorkspace(page);
  const second = await page.context().newPage();
  try {
    await second.goto(url + '#file/lib%2Fb.ts');
    for (const [tab, note] of [[page, 'First tab review'], [second, 'Second tab review']]) {
      if (typeof tab === 'string' || typeof note !== 'string') throw Error('Invalid test case');
      await tab.getByLabel('Rules inspected').fill('Intent');
      await tab.getByLabel('Review notes').fill(note);
      await tab.getByRole('button', { name: 'Record review', exact: true }).click();
    }
    await page.reload();
    assert.equal(await page.locator('#review-receipts details').count(), 1, 'Another tab must not erase the first review');
    await second.reload();
    assert.equal(await second.locator('#review-receipts details').count(), 1);
    return { passed: true, check: 'two-tab review preservation' };
  } finally { await second.close(); }
}
