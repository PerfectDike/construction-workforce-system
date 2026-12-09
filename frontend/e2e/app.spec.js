import { test, expect } from '@playwright/test'

async function signIn(page, email) {
  await page.goto('/')
  await page.getByLabel('Email').fill(email)
  await page.locator('input[name="password"]').fill('DemoPass123!')
  await page.getByRole('button', { name: 'Sign in' }).click()
  if (email === 'alex.admin@example.test') {
    await expect(page.getByRole('heading', { name: /Project, worker & account setup/ })).toBeVisible()
  } else {
    await expect(page.locator('.project-switcher select')).toBeVisible()
  }
}

async function ensureProjectApproved(page) {
  const navigation = page.getByRole('navigation', { name: 'Main navigation' })
  await navigation.getByRole('button', { name: 'Planning' }).click()
  const draftBanner = page.getByText('Draft schedule (not approved yet)')
  if (await draftBanner.isVisible()) {
    await page.getByRole('button', { name: 'Approve schedule' }).first().click()
    await expect(page.getByRole('heading', { name: 'Approve project schedule' })).toBeVisible()
    await page.getByRole('button', { name: /^Approve Version \d+$/ }).click()
    await expect(page.getByText(/Version \d+ approved and locked/)).toBeVisible()
    await page.getByRole('button', { name: 'Back to activities' }).click()
  }
}

test('invalid credentials are rejected without opening the workspace', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Email').fill('robin.dale@example.test')
  await page.locator('input[name="password"]').fill('wrong-password')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByText('Invalid sign-in details')).toBeVisible()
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
  await expect(page.getByRole('heading', { name: 'Assign a worker' })).toHaveCount(0)
})

test('project manager can open planning and the duration estimator', async ({ page }) => {
  await signIn(page, 'morgan.ellis@example.test')
  const navigation = page.getByRole('navigation', { name: 'Main navigation' })
  await ensureProjectApproved(page)
  await expect(page.getByRole('heading', { name: 'Planning', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: /Activities \(/ })).toBeVisible()
  await expect(page.getByRole('columnheader', { name: 'Must follow' })).toBeVisible()
  await page.getByRole('button', { name: 'Edit plan' }).first().click()
  await expect(page.getByLabel('Switch activity')).toBeVisible()
  await expect(page.getByText(/No newer version exists.*working schedule matches version/)).toBeVisible()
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
  await page.getByRole('button', { name: /^(Assign|Manage) workers$/ }).first().click()
  await expect(page.getByRole('heading', { name: 'Assign a worker' })).toBeVisible()
  await expect(page.getByText('Choose a date first.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Assign worker' })).toBeDisabled()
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
  await expect(page.getByRole('heading', { name: 'Report activity progress' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Submit progress' })).toBeDisabled()
  await page.getByLabel('Work date').fill('2026-11-02')
  await page.getByLabel('Progress %').fill('20')
  await expect(page.getByRole('button', { name: 'Submit progress' })).toBeEnabled()
  await page.screenshot({ path: '../output/playwright/site-progress-after.png', fullPage: true })
  await page.getByRole('button', { name: /Record worker hours/ }).click()
  await expect(page.getByRole('heading', { name: 'Report activity progress' })).toHaveCount(0)
  await expect(page.getByText('No worker assigned yet')).toBeVisible()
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
  await expect(page.getByRole('heading', { name: 'Create a new project' })).toBeVisible()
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
    await adminPage.getByRole('button', { name: 'Create account' }).click()
    await adminPage.getByLabel('Account email').fill(uniqueEmail)
    await adminPage.getByLabel('Project role').selectOption('SITE_OFFICER')
    await adminPage.getByLabel(/Assign to project/).selectOption('P001')
    await adminPage.locator('.setup-tool-card').getByRole('button', { name: 'Create account' }).click()
    await expect(adminPage.getByText(new RegExp(`Temporary password for ${uniqueEmail}`))).toBeVisible()

    await pmPage.bringToFront()
    await pmPage.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(pmPage.getByText(new RegExp(uniqueEmail))).toBeVisible({ timeout: 15000 })
  } finally {
    await pmContext.close()
    await adminContext.close()
  }
})
