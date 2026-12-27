import assert from 'node:assert/strict';

/** @param {import('@playwright/test').Page} page @param {string} url */
export async function checkDependencies(page,url) {
  await page.goto(url);
  await page.getByRole('link',{name:'Dependencies',exact:true}).click();
  const main = page.locator('main');
  await main.getByRole('heading',{name:'Declared and not imported'}).waitFor();
  await main.getByRole('button',{name:/stray/}).click();
  assert.equal(await page.locator('#source-dialog').isVisible(),true);
  await page.keyboard.press('Escape');
  await page.getByRole('link',{name:'Coverage',exact:true}).click();
  for (const label of ['Mutants killed','Survived']) {
    await main.locator('#coverage-files .ghead').getByText(label,{exact:true}).waitFor();
    await main.locator('#file-sort').selectOption({label});
    assert.equal(await main.locator('#file-rows .grow').first().locator('.fname').getAttribute('title'),label === 'Survived' ? 'app/routes.ts' : 'lib/queue.ts');
  }
  assert.match(await main.innerText(),/1\/4.*25\.0%/);
  assert.ok((await main.locator('#file-rows [data-col="5"]').allInnerTexts()).includes('·'), 'a file with no mutation reading shows a dot, not a zero');
  await page.goto(url+'#file/app%2Froutes.ts');
  await main.getByRole('heading',{name:'Test strength'}).waitFor();
  await main.getByRole('button',{name:/BooleanLiteral/}).click();
  assert.equal(await page.locator('#source-dialog').isVisible(),true);
}
