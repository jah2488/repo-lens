import { globSync, readFileSync } from 'node:fs';
import { chromium, type Page } from '@playwright/test';

const css = readFileSync('assets/report.css', 'utf8');

// Renders one HTML fragment under the report's own styles, so a test asserts what a person sees and can reach, not how the markup is built.
export async function inFragment<T>(html: string, run: (page: Page) => Promise<T>, colorScheme: 'light' | 'dark' = 'light'): Promise<T> {
  const cached = globSync(`${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-mac-*/chrome-headless-shell`).sort().at(-1);
  const browser = await chromium.launch({ headless: true, executablePath: process.env.REPO_LENS_BROWSER ?? cached });
  try {
    const page = await (await browser.newContext({ colorScheme, viewport: { width: 1200, height: 800 } })).newPage();
    await page.setContent(`<!doctype html><html data-theme="${colorScheme}"><body><main>${html}</main></body></html>`);
    await page.addStyleTag({ content: css });
    return await run(page);
  } finally { await browser.close(); }
}
