import assert from 'node:assert/strict';

/** @param {import('@playwright/test').Page} page @param {string} url */
export async function checkUnderstanding(page,url) {
  await page.goto(url);
  await page.getByRole('link',{name:'Understanding',exact:true}).click();
  const main = page.locator('main');
  await main.getByRole('heading',{name:'Understanding',exact:true}).waitFor();
  assert.deepEqual(await main.locator('tbody tr td:first-child').allTextContents(),['high.txt','low.txt','current.txt']);
  assert.deepEqual(await main.locator('tbody tr:first-child td:nth-child(n+3)').evaluateAll(cells => cells.map(c => getComputedStyle(c).textAlign)),['right','right','right','right']);
  assert.match(await main.innerText(),/unmeasured/i);
  await main.getByRole('link',{name:'low.txt',exact:true}).click();
  await page.locator('#review-rules').fill('data handling');
  await page.locator('#review-notes').fill('Read the file');
  await page.getByRole('button',{name:'Record review'}).click();
  await page.getByRole('link',{name:'Understanding',exact:true}).click();
  await main.getByRole('heading',{name:'Understanding',exact:true}).waitFor();
  assert.match(await main.locator('#browser-reads').innerText(),/1 read.*browser/i);
  assert.match(await main.innerText(),/record-reads/);
  await Promise.all([page.waitForEvent('download'),main.getByRole('button',{name:'Download reviews'}).click()]);
  // Agent lines left the Files table; the Understanding table carries the column and its sort.
  const sort = main.getByRole('button',{name:/^Agent lines/});
  assert.equal(await sort.count(),1);
  await sort.click();
  const sorted = await main.locator('tbody tr td:first-child').allTextContents();
  assert.ok(sorted.indexOf('high.txt') < sorted.indexOf('low.txt'));
  assert.ok(sorted.indexOf('current.txt') < sorted.indexOf('low.txt'));
  // Agent lines also sits with the other signals on the file page, and a file with no attribution reads as a dot.
  const agentRow = () => page.locator('.meter').filter({hasText:/Agent lines/}).first();
  await page.goto(url.split('#')[0]+'#file/current.txt');
  assert.match(await agentRow().innerText(),/Agent lines\s*\d+(\.\d+)?%/);
  await page.goto(url.split('#')[0]+'#file/low.txt');
  assert.match(await agentRow().innerText(),/Agent lines\s*·/);
  await page.getByRole('link',{name:'Map',exact:true}).first().click();
  assert.match(await page.locator('#map-overlay').innerText(),/Agent lines/);
}
