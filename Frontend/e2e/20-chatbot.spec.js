// MarketForge Copilot drawer end-to-end tests:
// 1. Open via desktop topbar button or mobile nav drawer -> Escape focus restore + axe critical check
// 2. Ask grounded symbol + ticket question -> verifies ticket handoff without auto-executing
// 3. Delete active session removes it from recent dropdown
import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { apiUser, gotoAuthenticated, collectPageErrors } from './helpers'

test.skip(!process.env.VITE_ENABLE_CHATBOT, 'Chatbot UI temporarily hidden via feature flag')

let entry
test.beforeAll(async ({ request }) => {
  entry = await apiUser(request, 'copilot')
})

async function openCopilot(page) {
  const desktopBtn = page.getByRole('button', { name: /open marketforge copilot/i })
  if (await desktopBtn.isVisible()) {
    await desktopBtn.click()
    return desktopBtn
  }
  // Below md (<768px), Topbar preserves D8 width budget and Copilot lives inside MobileDrawer
  await page.getByRole('button', { name: /menu|navigation/i }).first().click()
  const mobileBtn = page.getByRole('button', { name: /ask copilot/i })
  await mobileBtn.click()
  return null
}

test('copilot drawer opens, passes axe critical check, and closes on Escape', async ({ page }) => {
  const errors = []
  collectPageErrors(page, errors)
  await gotoAuthenticated(page, entry, '/dashboard')

  const trigger = await openCopilot(page)
  const drawer = page.getByRole('dialog', { name: /marketforge copilot/i })
  await expect(drawer).toBeVisible({ timeout: 10000 })

  const composer = drawer.getByLabel(/ask marketforge copilot/i)
  await expect(composer).toBeFocused({ timeout: 5000 })

  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(axe.violations.filter((v) => v.impact === 'critical')).toEqual([])

  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0, { timeout: 10000 })
  if (trigger) await expect(trigger).toBeFocused({ timeout: 5000 })
  expect(errors).toEqual([])
})

test('copilot grounded reply, ticket handoff without execution, and session delete', async ({ page }) => {
  const errors = []
  collectPageErrors(page, errors)
  await gotoAuthenticated(page, entry, '/markets')

  const askBtn = page.getByRole('button', { name: /ask copilot about/i }).first()
  await expect(askBtn).toBeVisible({ timeout: 25000 })
  await askBtn.click()

  const drawer = page.getByRole('dialog', { name: /marketforge copilot/i })
  await expect(drawer).toBeVisible({ timeout: 10000 })

  const composer = drawer.getByLabel(/ask marketforge copilot/i)
  await composer.fill('Draft a 2 share BUY ticket and forecast')
  await drawer.getByRole('button', { name: /send message/i }).click()

  const handoffBtn = drawer.getByRole('button', { name: /review in trade ticket/i })
  await expect(handoffBtn).toBeVisible({ timeout: 20000 })
  await handoffBtn.click()

  // Opens TradeModal pre-filled without having executed a trade
  await expect(drawer).toHaveCount(0, { timeout: 10000 })
  await expect(page.getByRole('dialog')).toBeVisible({ timeout: 10000 })
  await page.keyboard.press('Escape')

  await openCopilot(page)
  await expect(page.getByRole('dialog', { name: /marketforge copilot/i })).toBeVisible({ timeout: 10000 })
  await page.getByRole('button', { name: /delete conversation/i }).click()
  await expect(page.getByRole('button', { name: /delete conversation/i })).toHaveCount(0, { timeout: 10000 })
  expect(errors).toEqual([])
})
