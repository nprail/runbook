import { expect, test, type Page } from '@playwright/test'
import { seed, shot } from './fixtures'

/**
 * Phone-size checks for every surface: nothing may scroll sideways, and form
 * fields must use at least 16px text so iOS Safari doesn't zoom in on focus.
 */
const phone = {
  viewport: { width: 375, height: 812 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
}

async function checkPhoneLayout(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(300)
  const problems = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth
    const out: string[] = []
    if (document.documentElement.scrollWidth > vw + 1)
      out.push(`page is ${document.documentElement.scrollWidth}px wide`)
    const describe = (el: Element) =>
      `${el.tagName.toLowerCase()}${el.getAttribute('aria-label') ? `[${el.getAttribute('aria-label')}]` : ''}.${String(el.className).slice(0, 60)} "${(el.textContent ?? '').trim().slice(0, 40)}"`
    for (const el of document.querySelectorAll('body *')) {
      const r = el.getBoundingClientRect()
      if (!r.width || !r.height) continue
      // Ignore content inside an element that scrolls on purpose.
      let p = el.parentElement
      let clipped = false
      while (p && p !== document.body) {
        const ox = getComputedStyle(p).overflowX
        if (ox === 'auto' || ox === 'scroll' || ox === 'hidden') {
          clipped = true
          break
        }
        p = p.parentElement
      }
      if (!clipped && (r.right > vw + 1 || r.left < -1))
        out.push(
          `overflows: ${describe(el)} (${Math.round(r.left)}–${Math.round(r.right)})`,
        )
    }
    for (const el of document.querySelectorAll('input, select, textarea')) {
      const t = (el as HTMLInputElement).type
      if (['checkbox', 'radio', 'hidden', 'file', 'color'].includes(t)) continue
      const size = parseFloat(getComputedStyle(el).fontSize)
      if (size < 16) out.push(`zooms on focus (${size}px): ${describe(el)}`)
    }
    return [...new Set(out)].slice(0, 15)
  })
  await shot(page, `m-${name}`)
  expect(problems, name).toEqual([])
}

test.describe('admin on a phone', () => {
  test.use(phone)

  const pages: [string, string][] = [
    ['dashboard', '/admin'],
    ['services', '/admin/services'],
    ['roles', '/admin/roles'],
    ['training', '/admin/training'],
    ['reports', '/admin/reports'],
    ['kiosks', '/admin/kiosks'],
    ['users', '/admin/users'],
    ['settings', '/admin/settings'],
    ['print-links', '/admin/kiosks/print'],
  ]
  for (const [name, path] of pages) {
    test(name, async ({ page }) => {
      await page.goto(path)
      await expect(page.locator('main, body').first()).toBeVisible()
      await page.waitForLoadState('domcontentloaded')
      await expect(
        page.getByRole('status').filter({ hasText: /Loading…/ }),
      ).toHaveCount(0)
      await checkPhoneLayout(page, name)
    })
  }

  test('navigation menu', async ({ page }) => {
    await page.goto('/admin')
    await page.getByRole('button', { name: /menu/i }).click()
    await expect(page.getByRole('link', { name: 'Settings' })).toBeVisible()
    await checkPhoneLayout(page, 'nav')
  })

  test('role editor', async ({ page }) => {
    await page.goto('/admin/roles')
    await page
      .getByRole('button', { name: /^ProPresenter \d+$/ })
      .first()
      .click()
    await expect(page).toHaveURL(/roleId=/)
    await checkPhoneLayout(page, 'role-editor')
    await page.getByRole('button', { name: 'Add item' }).click()
    await checkPhoneLayout(page, 'add-item')
  })

  test('service dialogs', async ({ page }) => {
    await page.goto('/admin/services')
    await page.getByRole('button', { name: 'New one-off service' }).click()
    await checkPhoneLayout(page, 'new-service')
    await page.keyboard.press('Escape')
    await page.getByRole('tab', { name: 'Closed' }).click()
    await page.getByRole('button', { name: 'Recap' }).first().click()
    await expect(page.getByText('Average completion')).toBeVisible()
    await checkPhoneLayout(page, 'recap')
  })

  test('report detail', async ({ page }) => {
    await page.goto('/admin/reports')
    await page.getByRole('main').getByRole('button').nth(1).click()
    await checkPhoneLayout(page, 'report-detail')
  })

  test('add user', async ({ page }) => {
    await page.goto('/admin/users')
    await page.getByRole('button', { name: /Add admin/ }).click()
    await checkPhoneLayout(page, 'add-user')
  })

  test('preview a role', async ({ page }) => {
    await page.goto('/admin')
    await page.getByRole('link', { name: 'Preview kiosk' }).click()
    await expect(page.getByText(/viewing this role/)).toBeVisible()
    await checkPhoneLayout(page, 'preview')
  })
})

test.describe('signed out on a phone', () => {
  test.use({ ...phone, storageState: { cookies: [], origins: [] } })

  test('login', async ({ page }) => {
    await page.goto('/login')
    await checkPhoneLayout(page, 'login')
  })

  test('role page', async ({ page }) => {
    await page.goto(`/r/${seed().roleLinks['Sound']}`)
    await expect(
      page.getByRole('heading', { name: 'Sound', exact: true }),
    ).toBeVisible()
    await checkPhoneLayout(page, 'role-page')
    await page
      .getByRole('button', { expanded: false })
      .filter({ hasText: /\w{4}/ })
      .first()
      .click()
    await expect(
      page.getByRole('button', { name: 'Report a problem' }),
    ).toBeVisible()
    await checkPhoneLayout(page, 'role-page-detail')
  })

  test('station pairing screen', async ({ page }) => {
    await page.goto('/station')
    await checkPhoneLayout(page, 'station-pair')
  })

  test('paired station', async ({ page }) => {
    await page.addInitScript((token) => {
      localStorage.setItem('runbook.stationToken', token)
    }, seed().stationToken)
    await page.goto('/station')
    await expect(page.getByRole('heading').first()).toBeVisible()
    await checkPhoneLayout(page, 'station')
  })
})

test.describe('portrait iPad', () => {
  test.use({
    viewport: { width: 768, height: 1024 },
    deviceScaleFactor: 2,
    hasTouch: true,
  })

  test('station shows step details inline', async ({ browser }) => {
    const ctx = await browser.newContext({
      viewport: { width: 768, height: 1024 },
      deviceScaleFactor: 2,
      hasTouch: true,
    })
    const page = await ctx.newPage()
    await page.addInitScript((token) => {
      localStorage.setItem('runbook.stationToken', token)
    }, seed().stationToken)
    await page.goto('/station')
    await page
      .getByRole('button', { expanded: false })
      .filter({ hasText: /\w{4}/ })
      .first()
      .click()
    await expect(
      page.getByRole('button', { name: 'Report a problem' }),
    ).toBeVisible()
    await checkPhoneLayout(page, 'ipad-station')
    await ctx.close()
  })

  const ipadPages: [string, string][] = [
    ['ipad-dashboard', '/admin'],
    ['ipad-kiosks', '/admin/kiosks'],
    ['ipad-roles', '/admin/roles'],
  ]
  for (const [name, path] of ipadPages) {
    test(name, async ({ page }) => {
      await page.goto(path)
      await expect(
        page.getByRole('status').filter({ hasText: /Loading…/ }),
      ).toHaveCount(0)
      await checkPhoneLayout(page, name)
    })
  }
})
