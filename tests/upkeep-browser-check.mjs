import assert from 'node:assert/strict';

/** @param {import('@playwright/test').Page} page @param {string} url */
export async function checkUpkeep(page,url) {
  await page.goto(url);
  await page.getByRole('link',{name:'Dead code',exact:true}).click();
  const main = page.locator('main');
  await main.getByRole('heading',{name:'Files nothing imports'}).waitFor();
  assert.match(await main.innerText(),/lib\/orphan.ts/);
  assert.match(await main.innerText(),/2 places in audited files. 8 more/);
  const table = main.getByRole('table').filter({hasText:'exportedThing'});
  await table.getByRole('button',{name:'Line',exact:false}).click();
  assert.match(await table.locator('tbody tr').first().innerText(),/later/);
  await main.getByRole('searchbox',{name:'Filter unused',exact:true}).fill('exportedThing');
  assert.equal(await table.locator('tbody tr:visible').count(),1);
  await main.getByRole('button',{name:/exportedThing/}).click();
  assert.equal(await page.locator('#source-code .selected').getAttribute('data-line'),'2');
  await page.locator('#close-source').click();
  await page.getByRole('link',{name:'Run evidence',exact:true}).first().click();
  await main.getByRole('heading',{name:'Documentation claims'}).waitFor();
  assert.match(await main.innerText(),/removed.txt/);
  await page.goto(url+'#architecture');
  await main.getByRole('heading',{name:'Architecture',exact:true}).waitFor({timeout:3000});
  for (const colorScheme of /** @type {const} */ (['light','dark'])) {
    await page.emulateMedia({colorScheme});
    for (const width of [1280,390]) {
      await page.setViewportSize({width,height:850});
      const height = await page.evaluate(()=>document.documentElement.scrollHeight);
      if (width===1280) assert.ok(height<14000,'Architecture height '+height);
      assert.deepEqual(await main.locator('[role=cell]').evaluateAll(cells=>cells.filter(c=>c.scrollWidth>c.clientWidth+1).map(c=>c.textContent?.slice(0,40))),[]);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
  }
  const grid = main.getByRole('table',{name:'Changes the least'});
  assert.equal(await grid.locator('.grow').count(),10);
  assert.match(await grid.locator('.grow').first().innerText(),/Class8\b/);
  const classes = main.getByRole('table',{name:'Classes',exact:true});
  assert.equal(await classes.locator('.file-shortcut').count(),1);
  assert.equal(await classes.getByText('method1_5').isVisible(),false);
  await classes.locator('summary').first().press('Enter');
  await classes.getByText('method1_5').press('Enter');
  assert.equal(await page.locator('#source-code .selected').getAttribute('data-line'),'2');
  await page.locator('#close-source').click();
  await grid.getByRole('button',{name:/Best guess/}).press('Enter');
  assert.match(await grid.locator('.grow').first().innerText(),/49%/);
  await main.getByText('Show all 450').first().press('Enter');
  assert.equal(await grid.locator('.grow').count(),450);
  await main.getByText('save, line 1').first().press('Enter');
  assert.equal(await page.locator('#source-code .selected').getAttribute('data-line'),'1');
  await page.locator('#close-source').click();
  await page.goto(url+'#file/app%2Froutes.ts');
  await page.setViewportSize({width:1280,height:850});
  const block = main.locator('section').filter({has:page.getByRole('heading',{name:'Architecture',exact:true})}).last();
  await block.waitFor({timeout:3000});
  const height = (await block.boundingBox())?.height;
  assert.ok(height && height<1500,'Architecture block height '+height);
}
