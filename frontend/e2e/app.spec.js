import { test, expect } from '@playwright/test'

async function signIn(page, email) {
  await page.goto('/')
  await page.getByLabel('Email').fill(email)
  await page.locator('input[name="password"]').fill('DemoPass123!')
  await page.getByRole('button', { name: 'Sign in' }).click()
  if (email === 'alex.admin@example.test') {
    await expect(page.getByRole('heading', { name: /Set up projects, people and workers/ })).toBeVisible()
  } else {
    await expect(page.locator('.project-switcher select')).toBeVisible()
  }
}

async function ensureProjectApproved(page) {
  const navigation = page.getByRole('navigation', { name: 'Main navigation' })
  await navigation.getByRole('button', { name: 'Planning' }).click()
  await expect(page.getByRole('heading', { name: /Activities \(/ })).toBeVisible()
  const draftBanner = page.getByText('Draft schedule (not approved)')
  if (await draftBanner.first().isVisible()) {
    await page.getByRole('button', { name: 'Approve schedule' }).first().click()
    await expect(page.getByRole('heading', { name: 'Approve project schedule' })).toBeVisible()
    await page.getByRole('button', { name: /^Approve Version \d+$/ }).click()
    await page.getByRole('button', { name: /^Yes, approve Version \d+$/ }).click()
    await expect(page.getByText(/Version \d+ is approved/).first()).toBeVisible()
    await page.getByRole('button', { name: 'Back to activities' }).click()
  }
}

test('invalid credentials are rejected without opening the workspace', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Email').fill('robin.dale@example.test')
  await page.locator('input[name="password"]').fill('wrong-password')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByText('Email or password is incorrect.')).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeHidden()
})

test('viewer sees reports, cannot enter management areas, and is redirected away from restricted hashes', async ({ page }) => {
  await signIn(page, 'robin.dale@example.test')
  const navigation = page.getByRole('navigation', { name: 'Main navigation' })
  await expect(navigation.getByRole('button', { name: 'Overview' })).toBeVisible()
  await expect(navigation.getByRole('button', { name: 'Reports' })).toBeVisible()
  await expect(navigation.getByRole('button', { name: 'Setup' })).toHaveCount(0)
  await expect(navigation.getByRole('button', { name: 'Planning' })).toHaveCount(0)
  await expect(navigation.getByRole('button', { name: 'Workforce' })).toHaveCount(0)
  await expect(navigation.getByRole('button', { name: 'Site updates' })).toHaveCount(0)
  await expect(navigation.getByRole('button', { name: 'Duration estimator' })).toHaveCount(0)
  await page.goto('/#project=P001&tab=workforce&task=T102')
  await expect(page.getByRole('heading', { name: 'Book a worker' })).toHaveCount(0)
})

test('project manager can open planning and the duration estimator', async ({ page }) => {
  await signIn(page, 'morgan.ellis@example.test')
  const navigation = page.getByRole('navigation', { name: 'Main navigation' })
  await ensureProjectApproved(page)
  await expect(page.getByRole('heading', { name: 'Planning', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: /Activities \(/ })).toBeVisible()
  await expect(page.getByRole('columnheader', { name: 'Starts after' })).toBeVisible()
  await page.getByRole('button', { name: 'Edit plan' }).first().click()
  await expect(page.getByLabel('Switch activity')).toBeVisible()
  await expect(page.getByText(/No changes since Version \d+\./)).toBeVisible()
  await page.screenshot({ path: '../output/playwright/planning-detail-after.png', fullPage: true })
  await expect(page.getByRole('button', { name: 'Previous' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'All activities' }).click()
  await page.getByRole('button', { name: 'Add activity' }).click()
  await expect(page.getByRole('button', { name: 'Create activity' })).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('button', { name: 'Create activity' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Approve schedule' }).first().click()
  await expect(page.getByRole('heading', { name: 'Approve project schedule' })).toBeVisible()
  await page.getByRole('button', { name: 'Back to activities' }).click()
  await expect(navigation.getByRole('button', { name: 'Setup' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Project access' })).toHaveCount(0)
  await navigation.getByRole('button', { name: 'Duration estimator' }).click()
  await page.getByLabel('Planned days').fill('12')
  await page.getByRole('button', { name: /estimate/i }).click()
  await expect(page.getByText(/experimental|operational/i).first()).toBeVisible()
})

test('a project without an approved schedule opens activities before approval', async ({ page }) => {
  await page.route('**/api/projects/P001/baselines', route => route.fulfill({ json: { baselines: [] } }))
  await signIn(page, 'morgan.ellis@example.test')
  await expect(page.getByRole('heading', { name: 'No approved plan yet' })).toBeVisible()
  await page.getByRole('button', { name: 'Plan activities' }).click()
  await expect(page.getByRole('heading', { name: 'Planning', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add activity' })).toBeVisible()
})

test('manager sees allocation prerequisites before choosing a worker', async ({ page }) => {
  await signIn(page, 'morgan.ellis@example.test')
  await ensureProjectApproved(page)
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: 'Workforce' }).click()
  await page.getByRole('button', { name: /^(Book workers|Manage bookings)$/ }).first().click()
  await expect(page.getByRole('heading', { name: 'Book a worker' })).toBeVisible()
  await expect(page.getByText('Pick a date first.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Book worker', exact: true })).toBeDisabled()
  await page.screenshot({ path: '../output/playwright/workforce-detail-after.png', fullPage: true })
})

test('site officer chooses one kind of update at a time', async ({ page }) => {
  await page.route('**/api/tasks/*/workflow', async route => {
    const response = await route.fetch()
    const json = await response.json()
    await route.fulfill({ response, json: { ...json, allocations: [] } })
  })
  await signIn(page, 'casey.lane@example.test')
  const navigation = page.getByRole('navigation', { name: 'Main navigation' })
  await expect(navigation.getByRole('button', { name: 'Setup' })).toHaveCount(0)
  await expect(navigation.getByRole('button', { name: 'Planning' })).toHaveCount(0)
  await expect(navigation.getByRole('button', { name: 'Workforce' })).toHaveCount(0)
  await expect(navigation.getByRole('button', { name: 'Duration estimator' })).toHaveCount(0)
  await navigation.getByRole('button', { name: 'Site updates' }).click()
  await page.getByRole('button', { name: 'Report work' }).first().click()
  await expect(page.getByRole('button', { name: 'Progress on the activity', pressed: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Submit progress' })).toBeDisabled()
  await page.getByLabel('Work date').fill('2026-11-02')
  await page.getByLabel('Progress %').fill('20')
  await expect(page.getByRole('button', { name: 'Submit progress' })).toBeEnabled()
  await page.screenshot({ path: '../output/playwright/site-progress-after.png', fullPage: true })
  await page.getByRole('button', { name: /Hours a worker did/ }).click()
  await expect(page.getByRole('button', { name: 'Submit progress' })).toHaveCount(0)
  await expect(page.getByText('No workers are booked on this activity')).toBeVisible()
})

test('mobile navigation opens and exposes the permitted viewer pages', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'robin.dale@example.test')
  await page.getByRole('button', { name: 'Open navigation menu' }).click()
  const navigation = page.getByRole('navigation', { name: 'Main navigation' })
  await expect(navigation.getByRole('button', { name: 'Reports' })).toBeVisible()
  await navigation.getByRole('button', { name: 'Reports' }).click()
  await expect(page.getByRole('button', { name: 'Open navigation menu' })).toBeVisible()
})

test('mobile planning keeps actions and activities on the page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'morgan.ellis@example.test')
  await page.getByRole('button', { name: 'Open navigation menu' }).click()
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: 'Planning' }).click()
  await expect(page.getByRole('button', { name: 'Add activity' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Approve schedule' }).first()).toBeVisible()
  await expect(page.getByRole('heading', { name: /Activities \(/ })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('administrator sees only Setup, Overview, and Reports and manages project creation', async ({ page }) => {
  await signIn(page, 'alex.admin@example.test')
  const navigation = page.getByRole('navigation', { name: 'Main navigation' })
  await expect(navigation.getByRole('button', { name: 'Setup' })).toBeVisible()
  await expect(navigation.getByRole('button', { name: 'Overview' })).toBeVisible()
  await expect(navigation.getByRole('button', { name: 'Reports' })).toBeVisible()
  await expect(navigation.getByRole('button', { name: 'Planning' })).toHaveCount(0)
  await expect(navigation.getByRole('button', { name: 'Workforce' })).toHaveCount(0)
  await expect(navigation.getByRole('button', { name: 'Site updates' })).toHaveCount(0)
  await expect(navigation.getByRole('button', { name: 'Duration estimator' })).toHaveCount(0)
  await navigation.getByRole('button', { name: 'Setup' }).click()
  await expect(page.getByRole('heading', { name: 'Add a project' })).toBeVisible()
})

test('admin account assignment updates an already-open project manager view automatically', async ({ browser }) => {
  const pmContext = await browser.newContext()
  const adminContext = await browser.newContext()
  try {
    const pmPage = await pmContext.newPage()
    const adminPage = await adminContext.newPage()

    await signIn(pmPage, 'morgan.ellis@example.test')
    await ensureProjectApproved(pmPage)
    await pmPage.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: 'Overview' }).click()
    await expect(pmPage.getByRole('heading', { name: /Assigned project team/ })).toBeVisible()

    const uniqueEmail = `live.sync.${Date.now()}@example.test`
    await signIn(adminPage, 'alex.admin@example.test')
    await adminPage.getByRole('button', { name: 'Add person' }).click()
    await adminPage.getByLabel('Email address').fill(uniqueEmail)
    await adminPage.getByLabel('What they can do').selectOption('SITE_OFFICER')
    await adminPage.getByLabel(/Project \(you can change/).selectOption('P001')
    await adminPage.locator('.setup-tool-card').getByRole('button', { name: 'Add person' }).click()
    await expect(adminPage.getByText(new RegExp(`Temporary password for ${uniqueEmail}`))).toBeVisible()

    await pmPage.bringToFront()
    await pmPage.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(pmPage.getByText(new RegExp(uniqueEmail))).toBeVisible({ timeout: 15000 })
  } finally {
    await pmContext.close()
    await adminContext.close()
  }
})

test('a site officer report reaches the project manager, and the approval reaches the officer, without reloading', async ({ browser }) => {
  const pmContext = await browser.newContext()
  const officerContext = await browser.newContext()
  try {
    const pmPage = await pmContext.newPage()
    const officerPage = await officerContext.newPage()

    await signIn(pmPage, 'morgan.ellis@example.test')
    await ensureProjectApproved(pmPage)
    await pmPage.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: 'Site updates' }).click()
    const queueHeading = pmPage.getByRole('heading', { name: /Waiting for your approval/ })
    await expect(queueHeading).toBeVisible()
    const before = await queueHeading.textContent()

    await signIn(officerPage, 'casey.lane@example.test')
    await expect(officerPage.getByRole('heading', { name: 'Site updates', exact: true })).toBeVisible()
    await officerPage.getByRole('button', { name: 'Report work' }).first().click()
    await officerPage.getByLabel('Work date').fill('2026-11-03')
    await officerPage.getByLabel('Progress %').fill('35')
    await officerPage.getByRole('button', { name: 'Submit progress' }).click()
    await expect(officerPage.getByText('Sent. Your project manager will review it.')).toBeVisible()

    await expect(queueHeading).not.toHaveText(before, { timeout: 20000 })
    await expect(pmPage.getByText('casey.lane@example.test').first()).toBeVisible()

    await pmPage.getByRole('button', { name: 'Review' }).first().click()
    await pmPage.getByRole('button', { name: 'Approve', exact: true }).first().click()

    await expect(officerPage.getByText(/Approved, counted in Reports \(1\)/)).toBeVisible({ timeout: 20000 })
  } finally {
    await pmContext.close()
    await officerContext.close()
  }
})
