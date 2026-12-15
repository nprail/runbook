import { expect, test as setup } from '@playwright/test';
import { seed, shot } from './fixtures';

setup('sign in as the demo admin', async ({ page }) => {
  const { email, password } = seed();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByRole('heading', { name: /sign in/i })).toBeVisible();

  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('wrong-password');
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page.getByText(/incorrect|wrong|invalid/i)).toBeVisible();
  await page.getByLabel('Password').fill(password);
  await shot(page, '00-login');
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await page.context().storageState({ path: 'e2e/.auth/admin.json' });
});
