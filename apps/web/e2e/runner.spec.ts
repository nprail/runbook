import { expect, test } from '@playwright/test'
import { seed, shot } from './fixtures'

test.describe('phone role page', () => {
  test.use({
    storageState: { cookies: [], origins: [] },
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  })

  test('checks an item, survives a reload, and sends a report', async ({
    page,
  }) => {
    const slug = seed().roleLinks['ProPresenter']!
    await page.goto(`/r/${slug}`)
    await expect(
      page.getByRole('heading', { name: 'ProPresenter', exact: true }),
    ).toBeVisible()
    await page.getByRole('tab', { name: /Service/ }).click()

    const box = page
      .getByRole('checkbox')
      .filter({ has: page.locator('[class*="border-dim"]') })
      .first()
    const name = await box.getAttribute('aria-label')
    await box.click()
    await expect(page.getByRole('checkbox', { name: name! })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    await page.reload()
    await page.getByRole('tab', { name: /Service/ }).click()
    await expect(page.getByRole('checkbox', { name: name! })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    await shot(page, '10-phone', false)

    await page.getByRole('tab', { name: /Setup/ }).click()
    await page.getByRole('button', { name: /Open today/ }).click()
    await page.getByRole('button', { name: 'Report a problem' }).click()
    const sheet = page.getByRole('dialog')
    await sheet
      .getByPlaceholder('Describe the problem')
      .fill('Playlist folder is missing. Only last year shows up.')
    await shot(page, '11-phone-report', false)
    await sheet.getByRole('button', { name: 'Send report' }).click()
    await expect(page.getByText(/Report sent/)).toBeVisible()

    // Per-item note, saved on the run and kept across reloads.
    await page.getByRole('button', { name: 'Add a note' }).click()
    await page
      .getByPlaceholder('Anything the next person should know')
      .fill('Used the backup playlist this week.')
    await page.getByRole('button', { name: 'Save note' }).click()
    await expect(page.getByText('Note saved')).toBeVisible()
    await page.reload()
    await page.getByRole('tab', { name: /Setup/ }).click()
    await page.getByRole('button', { name: /Open today/ }).click()
    await expect(
      page.getByText('Used the backup playlist this week.'),
    ).toBeVisible()

    // Training tab lists the role's training.
    await page.getByRole('tab', { name: /Training/ }).click()
    await expect(
      page.getByRole('button', { name: /Loading a playlist in ProPresenter/ }),
    ).toBeVisible()
    await shot(page, '15-phone-training', false)
  })

  test('a bad link explains itself', async ({ page }) => {
    await page.goto('/r/not-a-real-link')
    await expect(page.getByText(/This link doesn’t work/)).toBeVisible()
  })
})

test.describe('station', () => {
  test.use({
    viewport: { width: 1180, height: 820 },
    deviceScaleFactor: 2,
    hasTouch: true,
  })

  test('pairs with a code, switches roles and checks items', async ({
    page,
    browser,
  }) => {
    // Create a code as the admin, then pair a fresh (signed-out) station.
    await page.goto('/admin/kiosks')
    await page.getByLabel('Station name').fill('Test station')
    await page
      .getByRole('button', { name: 'ProPresenter', exact: true })
      .click()
    await page
      .getByRole('button', { name: 'Lobby screens', exact: true })
      .click()
    await page.getByRole('button', { name: 'Create pairing code' }).click()
    const code = (await page.getByLabel('Pairing code').textContent())!

    const ctx = await browser.newContext({
      viewport: { width: 1180, height: 820 },
      deviceScaleFactor: 2,
      hasTouch: true,
      colorScheme: 'dark',
      timezoneId: 'America/New_York',
    })
    const station = await ctx.newPage()
    await station.goto('/station')
    await station.getByLabel('Pairing code').fill(code.toLowerCase())
    await station.getByRole('button', { name: 'Pair station' }).click()
    await expect(station.getByText('Which role are you serving?')).toBeVisible()
    await station.getByRole('button', { name: 'ProPresenter' }).click()
    await expect(
      station.getByRole('heading', { name: 'ProPresenter', exact: true }),
    ).toBeVisible()
    await station.getByRole('tab', { name: 'Lobby screens' }).click()
    await expect(
      station.getByRole('heading', { name: 'Lobby screens', exact: true }),
    ).toBeVisible()
    await station.getByRole('tab', { name: 'ProPresenter' }).click()
    await station.getByRole('tab', { name: /Setup/ }).click()
    await station.getByRole('button', { name: /Open today/ }).click()
    await expect(
      station.getByText('Selected step').filter({ visible: true }),
    ).toBeVisible()
    await shot(station, '12-station', false)

    // The station remembers its role after a reload.
    await station.reload()
    await expect(
      station.getByRole('heading', { name: 'ProPresenter', exact: true }),
    ).toBeVisible()
    await ctx.close()

    // The new station shows up for the admin.
    await page.reload()
    await expect(page.getByText('Test station')).toBeVisible()
  })

  test('the report from the phone reaches the admin inbox', async ({
    page,
  }) => {
    await page.goto('/admin/reports')
    await expect(
      page
        .getByText('Playlist folder is missing. Only last year shows up.')
        .first(),
    ).toBeVisible()
    await shot(page, '13-report-inbox')
  })

  test('admin preview of a role', async ({ page }) => {
    await page.goto('/admin')
    await page
      .getByRole('link', { name: /Open a role|Preview/i })
      .first()
      .click()
    await expect(
      page.getByText(/viewing this role’s checklist as an admin/),
    ).toBeVisible()
    await shot(page, '14-preview')
  })
})
