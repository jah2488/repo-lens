import assert from 'node:assert/strict';

/** @param {import('@playwright/test').Page} page @param {string[]} urls @param {string} hostile @param {string} first */
export async function checkChanges(page, urls, hostile, first) {
  const main = page.locator('main');
  await page.goto(urls[0] + '#tour');
  await main.getByRole('link', { name: /1 new finding.*1 file moved in coverage/ }).click();
  for (const name of ['Findings','Files','Map','Fixes','Conventions']) await main.getByRole('heading', { name, exact: true }).waitFor();
  assert.ok((await main.innerText()).includes(hostile));
  assert.equal(await main.locator('img').count(),0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await main.getByRole('link', { name: new RegExp('P1') }).click();
  await main.locator('[data-fingerprint] details[open]').waitFor();
  await page.goto(urls[1] + '#changes');
  assert.match(await main.innerText(), /previous audit had no review/i);
  assert.equal(await main.locator('table').count(),0);
  await page.goto(urls[2] + '#changes');
  assert.equal((await main.innerText()).trim(),first);
}
