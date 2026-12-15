import { expect, test } from '@playwright/test'
import { shot } from './fixtures'

test('dashboard shows the live service, roles and attention', async ({
  page,
}) => {
  await page.goto('/admin')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByText('ProPresenter').first()).toBeVisible()
  await expect(
    page.getByText(/needs attention|attention/i).first(),
  ).toBeVisible()
  await shot(page, '01-dashboard')
})

test('services list and schedule rules', async ({ page }) => {
  await page.goto('/admin/services')
  await expect(page.getByText('Sunday 9:00 AM').first()).toBeVisible()
  await shot(page, '02-services')
  // A closed service opens its Recap, listing each role's run for reopening.
  await page.getByRole('tab', { name: 'Closed' }).click()
  await page.getByRole('button', { name: 'Recap' }).first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('Average completion')).toBeVisible()
  await expect(
    dialog.getByRole('button', { name: 'Reopen run' }).first(),
  ).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
})

test('checklist editor: add an item to the draft and discard it', async ({
  page,
}) => {
  await page.goto('/admin/roles')
  await page
    .getByRole('region', { name: 'Roles' })
    .getByRole('button', { name: /^Sound \d+$/ })
    .click()
  await expect(page).toHaveURL(/roleId=/)
  await shot(page, '03-roles')
  await page.getByRole('button', { name: 'Add item' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Title').fill('Label the spare XLR cables')
  await dialog.getByRole('button', { name: 'Add item' }).click()
  await expect(page.getByText('Label the spare XLR cables')).toBeVisible()
  await expect(page.getByText(/^Draft/).first()).toBeVisible()
  page.once('dialog', (d) => void d.accept())
  await page.getByRole('button', { name: /discard/i }).click()
  await expect(page.getByText('Label the spare XLR cables')).toHaveCount(0)
})

test('training library', async ({ page }) => {
  await page.goto('/admin/training')
  await expect(page.getByRole('heading', { name: 'Training' })).toBeVisible()
  await shot(page, '04-training')
})

test('reports inbox', async ({ page }) => {
  await page.goto('/admin/reports')
  await expect(page.getByRole('heading', { name: 'Reports' })).toBeVisible()
  await shot(page, '05-reports')
})

test('kiosks: create a pairing code', async ({ page }) => {
  await page.goto('/admin/kiosks')
  await expect(page.getByText('Media desk iPad')).toBeVisible()
  await page.getByLabel('Station name').fill('Lighting iPad')
  await page.getByRole('button', { name: 'Lighting', exact: true }).click()
  await page.getByRole('button', { name: 'Create pairing code' }).click()
  await expect(page.getByLabel('Pairing code')).toHaveText(
    /^[A-Z0-9]{4} [A-Z0-9]{4}$/,
  )
  await shot(page, '06-kiosks')
})

test('users: add an admin with a temporary password', async ({ page }) => {
  await page.goto('/admin/users')
  await page.getByRole('button', { name: 'Add admin' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name').fill('Jordan Lee')
  await dialog.getByLabel('Email').fill('jordan@example.org')
  await dialog.getByRole('button', { name: 'Add admin' }).click()
  await expect(dialog.getByText(/temporary password/i)).toBeVisible()
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByText('jordan@example.org')).toBeVisible()
  await shot(page, '07-users')
})

test('settings: save a change', async ({ page }) => {
  await page.goto('/admin/settings')
  const field = page.getByLabel('Station idle reset')
  await field.fill('15')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('Settings saved')).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('Station idle reset')).toHaveValue('15')
  await shot(page, '08-settings')
})
