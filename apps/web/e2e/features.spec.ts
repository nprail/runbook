import { expect, test } from '@playwright/test'
import { seed, shot } from './fixtures'

test('one-off steps show on that service’s checklist only', async ({
  page,
  browser,
}) => {
  await page.goto('/admin/services')
  const live = page
    .locator('div')
    .filter({ has: page.getByText('Live', { exact: true }) })
    .filter({ has: page.getByRole('button', { name: 'Steps' }) })
    .last()
  await live.getByRole('button', { name: 'Steps' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Role').selectOption({ label: 'Camera 1' })
  await dialog
    .getByLabel('Step', { exact: true })
    .fill('Frame the baptism tank')
  await dialog.getByPlaceholder('min').fill('10')
  await dialog.getByRole('button', { name: 'Add step' }).click()
  await expect(dialog.getByText('Frame the baptism tank')).toBeVisible()
  await shot(page, '40-one-off-steps', false)
  await dialog.getByRole('button', { name: 'Save steps' }).click()
  await expect(page.getByText('Steps saved')).toBeVisible()
  await expect(page.getByText('+ 1 extra step for this service')).toBeVisible()

  const ctx = await browser.newContext({ storageState: undefined })
  const phone = await ctx.newPage()
  await phone.goto(`/r/${seed().roleLinks['Camera 1']!}`)
  await phone.getByRole('tab', { name: /Setup/ }).click()
  const row = phone
    .locator('div')
    .filter({
      has: phone.getByRole('checkbox', { name: 'Frame the baptism tank' }),
    })
    .last()
  await expect(row.getByText('This service only')).toBeVisible()
  await ctx.close()
})

test('a volunteer asks for help and sees a leader is coming', async ({
  page,
  browser,
}) => {
  const ctx = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  const phone = await ctx.newPage()
  await phone.goto(`/r/${seed().roleLinks['Sound']!}`)
  await phone.getByRole('button', { name: 'Need help' }).click()
  await phone
    .getByRole('textbox', { name: /What's going on/ })
    .fill('Mic 3 has no signal')
  await phone.getByRole('button', { name: 'Get help now' }).click()
  await expect(
    phone.getByText('A leader has been told. Help is coming.'),
  ).toBeVisible()
  await shot(phone, '41-phone-help', false)

  await page.goto('/admin')
  const card = page.getByLabel('Sound needs help')
  await expect(card).toContainText('Mic 3 has no signal')
  await shot(page, '42-dashboard-help', false)
  await card.getByRole('button', { name: 'I’m on my way' }).click()
  await expect(phone.getByText(/is on the way\./)).toBeVisible()

  await phone.getByRole('button', { name: 'I’m OK now' }).click()
  await expect(phone.getByRole('button', { name: 'Need help' })).toBeVisible()
  await expect(page.getByLabel('Sound needs help')).toHaveCount(0)
  await ctx.close()
})

test('trends show recent weeks', async ({ page }) => {
  await page.goto('/admin/trends')
  await expect(page.getByRole('heading', { name: 'Trends' })).toBeVisible()
  await expect(page.getByRole('img', { name: /^Steps checked:/ })).toBeVisible()
  await expect(
    page.getByLabel('Most skipped').getByRole('listitem').first(),
  ).toBeVisible()
  await expect(page.getByRole('heading', { name: 'By role' })).toBeVisible()
  await shot(page, '43-trends')
  await page.getByRole('button', { name: 'Show as table' }).click()
  await expect(page.getByRole('table')).toBeVisible()
})

test('light theme, chosen per device', async ({ page }) => {
  await page.goto('/admin')
  await page.emulateMedia({ colorScheme: 'dark' })
  const html = page.locator('html')
  await expect(html).toHaveAttribute('data-theme', 'dark')
  const toggle = page.getByRole('button', { name: /^Appearance/ }).last()
  await toggle.click()
  await expect(html).toHaveAttribute('data-theme', 'light')
  await shot(page, '44-dashboard-light')
  await page.reload()
  await expect(html).toHaveAttribute('data-theme', 'light')
  await page.goto('/admin/trends')
  await shot(page, '45-trends-light')
  // Back to following the device.
  await page
    .getByRole('button', { name: /^Appearance/ })
    .last()
    .click()
  await page
    .getByRole('button', { name: /^Appearance/ })
    .last()
    .click()
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(html).toHaveAttribute('data-theme', 'light')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(html).toHaveAttribute('data-theme', 'dark')
})

test('settings offers notifications on this device', async ({ page }) => {
  await page.goto('/admin/settings')
  await expect(
    page.getByRole('heading', { name: 'Notifications on this device' }),
  ).toBeVisible()
  // Headless Chromium reports notifications as blocked; a real browser offers the button.
  await expect(
    page
      .getByRole('button', { name: 'Turn on notifications' })
      .or(page.getByText(/Notifications are blocked/)),
  ).toBeVisible()
})

test('clickable things show the pointer cursor', async ({ page }) => {
  await page.goto('/admin/services')
  const cursor = (l: import('@playwright/test').Locator) =>
    l.evaluate((el) => getComputedStyle(el).cursor)
  expect(
    await cursor(page.getByRole('button', { name: 'Steps' }).first()),
  ).toBe('pointer')
  expect(await cursor(page.getByRole('tab').first())).toBe('pointer')
  expect(await cursor(page.getByRole('link', { name: 'Trends' }).first())).toBe(
    'pointer',
  )
})
