import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';

export type Seed = { email: string; password: string; roleLinks: Record<string, string>; stationToken: string };
export const seed = (): Seed => JSON.parse(readFileSync(resolve(import.meta.dirname, '.seed.json'), 'utf8'));

export async function shot(page: Page, name: string, fullPage = true) {
  // SSE keeps a request open, so wait for fonts and a settle instead of networkidle.
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `e2e/screenshots/${name}.png`, fullPage });
}
