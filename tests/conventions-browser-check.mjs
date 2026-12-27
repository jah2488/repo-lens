import assert from 'node:assert/strict';

/** @param {import('@playwright/test').Page} page @param {string} url */
export async function checkConventions(page, url) {
  await page.goto(url + '#tour/policy');
  const main = page.locator('main');
  const card = await main.locator('.convention').innerText();
  await page.getByRole('link',{name:'Conventions',exact:true}).first().click();
  await main.getByRole('heading',{name:'Confirmed',exact:true}).waitFor();
  assert.equal(await main.locator('.convention').first().innerText(),card);
  assert.match(await main.innerText(),/awaiting an engineer/i);
  assert.equal(await main.locator('img').count(),0);
  await main.locator('.convention').first().getByRole('button',{name:'app/routes.ts:2',exact:true}).first().click();
  assert.equal(await page.locator('#source-code .selected').getAttribute('data-line'),'2');
  await page.locator('#close-source').click();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
}
