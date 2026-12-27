import assert from 'node:assert/strict';

/** @param {import('@playwright/test').Page} page @param {string} url @param {string} screenshot */
export async function checkMap(page, url, screenshot) {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(url + '#files');
  await page.evaluate(() => localStorage.clear());
  await page.getByRole('link', { name: 'Map', exact: true }).click();
  const panel = page.locator('.map-panel');
  const hit = (/** @type {string} */ key) => page.locator(`g[data-map-select="${key}"]`);
  await page.locator('.map-dark').waitFor();
  assert.ok(await page.locator('.map-dark').evaluate(image => /** @type {HTMLImageElement} */ (image).decode().then(() => /** @type {HTMLImageElement} */ (image).naturalWidth)) > 0, 'the rendered SVG decodes as an image');
  assert.equal(await page.locator('g[data-map-select^="node:"]').count(), 4);
  assert.equal(await page.locator('.map-light').isVisible(), false, 'one theme image shows at a time, so targets stay aligned with the drawing');
  const card = await hit('node:routes').locator('rect').first().boundingBox(), canvas = await page.locator('.map-dark').boundingBox();
  assert.ok(card && canvas && card.y + card.height <= canvas.y + canvas.height, 'targets sit inside the visible drawing');
  assert.match(await panel.innerText(), /Connections backed by a measured import\s*1 of 2/);

  await hit('node:routes').click();
  assert.match(await panel.innerText(), /POST \/jobs[\s\S]*50\.0% \(1\/2 lines in 1 of 1 files\)[\s\S]*Not reviewed[\s\S]*Analyzer diagnostics\s*Unmeasured/);
  await hit('node:queue').click();
  assert.match(await panel.innerText(), /Line coverage\s*Unmeasured/);

  // The arrow itself is the target, as on PR Lens.
  await hit('edge:routes-queue').locator('path').click({ force: true });
  assert.match(await panel.innerText(), /POST \/jobs to Queue[\s\S]*measured import/);
  await panel.getByRole('button', { name: 'app/routes.ts:2', exact: true }).click();
  assert.equal(await page.locator('#source-code .selected').getAttribute('data-line'), '2');
  await page.locator('#close-source').click();
  await hit('edge:worker-mailer').locator('path').click({ force: true });
  assert.match(await panel.innerText(), /source-supported/);

  await page.getByLabel('Overlay').selectOption('coverage');
  assert.match(await hit('node:routes').getAttribute('aria-label') ?? '', /50% lines/);
  assert.match(await hit('node:queue').getAttribute('class') ?? '', /tier-unknown/);
  assert.match(await hit('node:routes').getAttribute('class') ?? '', /tier-plain/, 'one measured node has nothing to rank against, so it takes no colour');
  assert.equal(await hit('node:mailer').locator('text').count(), 0, 'a node with no source carries no measurement chip');
  await page.getByLabel('Overlay').selectOption('findings');
  assert.match(await hit('node:routes').getAttribute('aria-label') ?? '', /not reviewed/);
  await page.getByLabel('Overlay').selectOption('diagnostics');
  assert.match(await hit('node:routes').getAttribute('aria-label') ?? '', /unmeasured/);
  await page.getByLabel('Overlay').selectOption('coverage');
  await page.screenshot({ path: screenshot, fullPage: true });
  await checkMapViewport(page, hit, panel);

  await page.getByRole('button', { name: 'Flow: Accept a job', exact: true }).click();
  await page.getByRole('button', { name: 'Next step', exact: true }).click();
  assert.match(await panel.innerText(), /Step 1 of 1[\s\S]*enqueue job[\s\S]*REQUEST\s*Job\s[\s\S]*"id": 1/);
  assert.equal(await page.getByRole('button', { name: 'Next step', exact: true }).isDisabled(), true);

  await page.getByRole('button', { name: 'Data model', exact: true }).click();
  await hit('table:jobs').focus();
  await page.keyboard.press('Enter');
  assert.match(await panel.innerText(), /jobs[\s\S]*payload\s*jsonb/);
  assert.match(await panel.innerText(), /lib\/schema\.ts:2/);

  await page.locator('#theme-toggle').click();
  assert.equal(await page.locator('.map-light').isVisible(), true);
  assert.equal(await page.locator('.map-dark').isVisible(), false);

  assert.match(await page.locator('main').innerText(), /Measured imports the map omits[\s\S]*Worker\s*Queue\s*1[\s\S]*Source files outside the map \(1\)[\s\S]*lib\/orphan\.ts/);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'the map page does not scroll sideways on a phone');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.emulateMedia({ colorScheme: null });
  return { passed: true };
}

/** @param {import('@playwright/test').Page} page @param {string} url @param {string} hostile */
export async function checkMapCompared(page, url, hostile) {
  await page.goto(url + '#map');
  const panel = page.locator('.map-panel');
  await page.locator('g[data-map-select="node:worker"]').click();
  assert.match(await panel.innerText(), /added/);
  assert.equal(await panel.locator('h2').innerText(), hostile, 'an authored label is shown as text');
  assert.equal(await page.evaluate(() => /** @type {any} */ (window).__xss), undefined);
  assert.equal(await page.locator('main img[src="x"]').count(), 0);
  assert.match(await page.locator('main table').first().locator('thead').innerText(), /Change/i);
  await page.locator('g[data-map-select="edge:queue-legacy"] path').click({ force: true });
  assert.match(await panel.innerText(), /removed[\s\S]*lib\/legacy\.ts:2 at ffffffffffff/);
  assert.doesNotMatch(await panel.innerText(), /measured import|source-supported/, 'a removed connection carries no evidence state');
  return { passed: true };
}

/** @param {import('@playwright/test').Page} page @param {string} url */
export async function checkMapAbsent(page, url) {
  await page.goto(url + '#map');
  assert.match(await page.locator('main').innerText(), /No map was authored for this snapshot/);
  return { passed: true };
}

/**
 * Wheel zooms about the pointer, a drag pans, a plain click still selects, and full screen gives the drawing the window.
 * @param {import('@playwright/test').Page} page @param {(key: string) => import('@playwright/test').Locator} hit @param {import('@playwright/test').Locator} panel
 */
async function checkMapViewport(page, hit, panel) {
  const stage = page.locator('.map-stage');
  const view = () => page.locator('.map-canvas').evaluate(canvas => { const matrix = new DOMMatrix(getComputedStyle(canvas).transform); return { scale: matrix.a, x: matrix.e, y: matrix.f }; });
  const card = () => hit('node:routes').locator('rect').first().boundingBox();
  await hit('node:queue').click();
  const selected = await panel.locator('h2').innerText();
  assert.deepEqual(await view(), { scale: 1, x: 0, y: 0 }, 'the map starts fitted');

  const before = await card(), scrolled = await page.evaluate(() => scrollY);
  assert.ok(before, 'the route card is visible');
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.mouse.wheel(0, -400);
  const zoomed = await view(), after = await card();
  assert.ok(after, 'the zoomed card is visible');
  assert.ok(zoomed.scale > 1.2, 'wheeling up zooms in');
  assert.ok(Math.abs(after.x + after.width / 2 - (before.x + before.width / 2)) < 2 && Math.abs(after.y + after.height / 2 - (before.y + before.height / 2)) < 2, 'the point under the pointer stays under it');
  assert.equal(await page.evaluate(() => scrollY), scrolled, 'the wheel zooms the map and does not scroll the page');
  await page.mouse.wheel(0, 100000);
  assert.ok((await view()).scale >= 0.2 && (await view()).scale < 1, 'zooming out stops at a floor');
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  assert.deepEqual(await view(), { scale: 1, x: 0, y: 0 });

  // A drag that starts on a card moves the map and leaves the selection alone.
  const start = await card();
  assert.ok(start, 'the drag target is visible');
  await page.mouse.move(start.x + 10, start.y + 10);
  await page.mouse.down();
  await page.mouse.move(start.x + 70, start.y + 40, { steps: 6 });
  await page.mouse.up();
  const panned = await view();
  assert.ok(Math.abs(panned.x - 60) < 2 && Math.abs(panned.y - 30) < 2, 'dragging pans by the distance dragged');
  assert.equal(await panel.locator('h2').innerText(), selected, 'a drag does not select the card it started on');
  await hit('node:routes').click();
  assert.match(await panel.locator('h2').innerText(), /POST \/jobs/, 'a plain click still selects');
  assert.ok(Math.abs((await view()).x - 60) < 2, 'selecting keeps the reader where they panned to');

  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  assert.ok((await view()).scale > 1);
  await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
  await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
  assert.ok((await view()).scale < 1);

  const small = await stage.boundingBox();
  await page.getByRole('button', { name: 'Full screen', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: 'Full screen', exact: true }).getAttribute('aria-pressed'), 'true');
  const large = await stage.boundingBox(), window = page.viewportSize();
  assert.ok(small && large && window, 'the drawing has a viewport in both modes');
  assert.ok(large.height > small.height && large.height > window.height * 0.7, 'full screen gives the drawing most of the window');
  const drawn = await page.locator('.map-canvas').boundingBox();
  assert.ok(drawn, 'the full-screen canvas is visible');
  assert.ok(Math.abs(drawn.x + drawn.width / 2 - (large.x + large.width / 2)) < 3 && Math.abs(drawn.y + drawn.height / 2 - (large.y + large.height / 2)) < 3, 'the drawing is centered in the full-screen stage');
  assert.ok(drawn.width > large.width * 0.85 || drawn.height > large.height * 0.85, 'and scaled to fill it');
  assert.ok(drawn.width <= large.width + 1 && drawn.height <= large.height + 1, 'without spilling past it');
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  const closer = await page.locator('.map-canvas').boundingBox();
  assert.ok(closer, 'the zoomed canvas is visible');
  assert.ok(Math.abs(closer.x + closer.width / 2 - (large.x + large.width / 2)) < 3 && Math.abs(closer.y + closer.height / 2 - (large.y + large.height / 2)) < 3, 'the zoom buttons keep the drawing centered');
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  assert.equal(await page.locator('.side').evaluate(sidebar => { const box = sidebar.getBoundingClientRect(); return document.elementFromPoint(box.left + 5, box.top + 5)?.closest('.side') !== null; }), false, 'the map covers the rest of the report');
  await hit('node:queue').click();
  assert.equal(await page.getByRole('button', { name: 'Full screen', exact: true }).getAttribute('aria-pressed'), 'true', 'selecting does not leave full screen');
  await page.keyboard.press('Escape');
  assert.equal(await page.getByRole('button', { name: 'Full screen', exact: true }).getAttribute('aria-pressed'), 'false', 'Escape leaves full screen');
  await page.getByRole('button', { name: 'Flow: Accept a job', exact: true }).click();
  assert.deepEqual(await view(), { scale: 1, x: 0, y: 0 }, 'another lens starts fitted');
  await page.getByRole('button', { name: 'Architecture', exact: true }).click();
  await page.getByLabel('Overlay').selectOption('coverage');
}
