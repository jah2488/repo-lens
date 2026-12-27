import assert from 'node:assert/strict';

/** @param {import('@playwright/test').Page} page @param {string} url @param {string} screenshot */
export async function checkTasks(page, url, screenshot) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(url.split('#')[0] + '#patterns');
  await page.reload();
  assert.ok(await page.locator('[data-task-finding]').count(), 'Findings expose a task export action');
  await page.locator('[data-task-finding]').first().click();
  const editor = page.locator('#task-dialog');
  await editor.waitFor();
  const initial = await page.getByLabel('Markdown preview').inputValue();
  assert.match(initial, /Awaiting verification/);
  assert.match(initial, /Counterevidence:/);
  assert.equal(await page.locator('#task-mode option[value="fix"]').isDisabled(), true, 'Unproven concerns cannot enter fix mode');
  await page.getByLabel('Task instructions').fill('Investigate this boundary only. Keep the failure visible.');
  await page.getByLabel('Check 1 evidence').fill('');
  await page.getByLabel('Check 1 result').selectOption('passed');
  assert.equal(await page.locator('#task-verification-state').innerText(), 'Awaiting verification');
  assert.match(await page.getByLabel('Markdown preview').inputValue(), /passed selected, evidence missing/);
  await page.getByLabel('Check 1 evidence').fill('Compared the cited source at the recorded revision. Evidence: source-review.md');
  await page.getByRole('button', { name: 'Close task editor' }).click();
  await page.reload();
  await page.locator('[data-task-finding]').first().click();
  assert.equal(await page.getByLabel('Task instructions').inputValue(), 'Investigate this boundary only. Keep the failure visible.');
  assert.equal(await page.getByLabel('Check 1 result').inputValue(), 'passed');
  await page.getByLabel('Task mode').selectOption('regression');
  assert.match(await page.getByLabel('Markdown preview').inputValue(), /Add regression test/);
  assert.equal(await page.getByLabel('Check 1 result').inputValue(), 'pending', 'Modes own separate drafts');
  await page.getByLabel('Task mode').selectOption('investigate');
  assert.equal(await page.getByLabel('Check 1 result').inputValue(), 'passed');
  const expected = await page.getByLabel('Markdown preview').inputValue();
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: /** @param {string} text */ async (text) => { document.documentElement.dataset.copiedTask = text; } } });
  });
  await page.getByRole('button', { name: 'Copy Markdown', exact: true }).click();
  assert.equal(await page.locator('html').getAttribute('data-copied-task'), expected, 'Clipboard API receives the exact preview');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download Markdown', exact: true }).click();
  const download = await downloadPromise;
  await download.saveAs(screenshot.replace(/\.png$/, '.md'));
  assert.match(download.suggestedFilename(), /\.md$/);
  const stream = await download.createReadStream();
  assert.ok(stream);
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  assert.equal(Buffer.concat(chunks).toString('utf8'), expected, 'Downloaded bytes match the complete preview');
  await page.screenshot({ path: screenshot });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await editor.evaluate(element => element.scrollWidth <= element.clientWidth), true, 'Editor contains mobile overflow');
  await page.keyboard.press('Escape');
  assert.equal(await editor.isVisible(), false);
  await page.getByRole('navigation', { name: 'Audit sections' }).getByRole('link', { name: 'Files', exact: true }).click();
  await page.locator('[data-files-view="table"]').click();
  await page.locator('#file-index-rows [data-file]').first().click();
  await page.locator('[data-task-file]').click();
  assert.match(await page.getByLabel('Markdown preview').inputValue(), /Production-to-test mapping is unrecorded/);
  await page.getByRole('button', { name: 'Close task editor' }).click();
  await page.locator('[data-task-function]').first().click();
  assert.match(await page.getByLabel('Markdown preview').inputValue(), /Function span:/);
  assert.match(await page.getByLabel('Markdown preview').inputValue(), /Cyclomatic:/);
  await page.getByRole('button', { name: 'Close task editor' }).click();
  await page.getByRole('button', { name: 'View source', exact: true }).click();
  await page.locator('#source-dialog').getByRole('button', { name: 'Create file task', exact: true }).click();
  assert.equal(await page.locator('#source-dialog').isVisible(), false);
  assert.match(await page.getByLabel('Markdown preview').inputValue(), /Function measurements:/);
  for (let index = 1; index <= 4; index++) {
    await page.getByLabel(`Check ${index} result`).selectOption('passed');
    await page.getByLabel(`Check ${index} evidence`).fill(`Synthetic UI verification note ${index}.`);
  }
  assert.equal(await page.locator('#task-verification-state').innerText(), 'Checks recorded (manual)');
  await page.getByLabel('Task instructions').fill('Changed scope. Previous check results require another review.');
  assert.equal(await page.locator('#task-verification-state').innerText(), 'Awaiting verification');
  assert.match(await page.getByLabel('Markdown preview').inputValue(), /task instructions changed; recheck earlier results/);
  assert.equal(await page.getByLabel('Check 1 evidence').inputValue(), 'Synthetic UI verification note 1.');
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw Error('Denied by fixture'); } } });
  });
  await page.getByRole('button', { name: 'Copy Markdown', exact: true }).click();
  await page.getByText('Clipboard unavailable.', { exact: false }).waitFor();
  await page.getByRole('button', { name: 'Close task editor' }).click();
  await page.getByRole('navigation', { name: 'Audit sections' }).getByRole('link', { name: /^Principles( \d+)?$/ }).click();
  await page.locator('#findings-list').waitFor();
  assert.ok(await page.locator('[data-evidence-state="source-supported"]').count(), 'Legacy verified findings are source-supported concerns');
  const reproduced = page.locator('.fblock').filter({ has: page.locator('[data-evidence-state="reproduced-defect"]') });
  if (await reproduced.count()) {
    await reproduced.first().locator('[data-task-finding]').click();
    assert.equal(await page.locator('#task-mode option[value="fix"]').isDisabled(), false);
    await page.getByLabel('Task mode').selectOption('fix');
    assert.match(await page.getByLabel('Markdown preview').inputValue(), /Reproduction:/);
    assert.match(await page.getByLabel('Markdown preview').inputValue(), /Expected:/);
    assert.equal(await page.locator('#task-verification-state').innerText(), 'Awaiting verification');
    await page.getByRole('button', { name: 'Close task editor' }).click();
  }
  return { passed: true, checks: ['finding/file/function tasks', 'unproven fix disabled', 'editable prompt', 'checklist evidence required', 'manual completion and changed-instructions invalidation', 'snapshot draft persistence', 'separate mode drafts', 'Markdown download parity', 'clipboard API parity and denied fallback', 'mobile editor', 'Escape dismissal', 'source-to-file task'] };
}
