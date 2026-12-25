import { expect, test, type Page } from '@playwright/test'

async function login(page: Page, role: string, origin = '') {
  await page.goto(origin + '/login')
  await page
    .getByLabel('用户名', { exact: true })
    .fill('demo_' + role, { timeout: 5000 })
  await page.getByLabel('密码', { exact: true }).fill('MockPass2026!')
  await page.getByLabel('密码', { exact: true }).press('Enter')
  await expect(page.getByRole('heading', { name: '工作概览' })).toBeVisible()
  await expect(page.getByRole('banner')).toContainText('demo_' + role)
}

const tableRow = (page: Page, text: string) =>
  page.locator('tbody tr').filter({ hasText: text }).first()
const control = (page: Page, field: string) => page.locator('#form-' + field)

async function edit(
  page: Page,
  name: string,
  fields: Record<string, string> = {},
  rowText?: string,
) {
  const within = rowText ? tableRow(page, rowText) : page
  await within.getByRole('button', { name, exact: true }).click()
  await expect(page.locator('dialog[open]')).toBeVisible()
  for (const [field, value] of Object.entries(fields)) {
    const input = control(page, field)
    if (
      await input.evaluate((e) => e.tagName === 'SELECT', undefined, {
        timeout: 4500,
      })
    )
      await input.selectOption(value)
    else await input.fill(value)
  }
}

const confirm = (page: Page) =>
  page.getByRole('button', { name: '确认提交' }).click()
async function save(
  page: Page,
  name: string,
  fields: Record<string, string> = {},
  rowText?: string,
) {
  await edit(page, name, fields, rowText)
  await confirm(page)
  await expect(page.getByText(name + '成功', { exact: false })).toBeVisible()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
}

for (const [role, path, title, forbidden] of [
  ['admin', 'accounts', '账号与角色', 'employees'],
  ['hr', 'employees', '员工档案', 'salaries'],
  ['lead', 'payroll-report', '人力成本', 'accounts'],
  ['manager', 'performance', '绩效评定', 'backups'],
  ['employee', 'salaries', '工资条', 'accounts'],
]) {
  test(`角色会话、路由和权限 ${role}`, async ({ page, context }) => {
    const errors: Error[] = []
    page.on('pageerror', (e) => errors.push(e))
    await login(page, role)
    await expect(
      page
        .getByRole('navigation', { name: '主导航' })
        .getByRole('link', { name: title, exact: true }),
    ).toBeVisible()
    await page.goto('/' + path)
    await page.reload()
    await expect(
      page.getByRole('heading', { name: title, exact: true }),
    ).toBeVisible()
    await page.goto('/' + forbidden)
    await expect(page.getByRole('heading', { name: '无权访问' })).toBeVisible()
    if (role === 'employee') {
      await page.goto('/employees')
      await expect(tableRow(page, 'E001')).toBeVisible()
      await expect(tableRow(page, 'E002')).toHaveCount(0)
      await context.clearCookies()
      await page.getByRole('button', { name: '刷新', exact: true }).click()
      await expect(page).toHaveURL(/\/login$/)
      await login(page, role)
    }
    await page.getByRole('button', { name: '退出', exact: true }).click()
    await expect(page).toHaveURL(/\/login$/)
    expect(errors).toEqual([])
  })
}

test('窄窗口可用键盘登录并从菜单访问表格', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page, 'hr')
  const menu = page.getByRole('button', { name: '菜单', exact: true })
  await menu.focus()
  await menu.press('Enter')
  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('link', { name: '员工档案' })
    .click()
  await expect(tableRow(page, 'E001')).toBeVisible()
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390)
  await page.screenshot({ path: testInfo.outputPath('mobile.png') })
})

test('员工档案、合同预警和异动审批', async ({ page, browser }, testInfo) => {
  await login(page, 'hr')
  await page.goto('/employees')
  await tableRow(page, 'E001').getByRole('button', { name: '查看档案' }).click()
  await expect(page.getByRole('heading', { name: '劳动合同' })).toBeVisible()
  await expect(page.getByText(/C2026-001/)).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('employee.png') })
  await page.goto('/contracts')
  await page.locator('#filter-expiringSoon').selectOption('true')
  await page.getByRole('button', { name: '查询', exact: true }).click()
  await expect(tableRow(page, 'C2026-001')).toContainText('是')
  await edit(page, '签订合同', {
    employeeId: '2',
    contractNo: 'TEST-INVALID',
    startDate: '2026-09-04',
    endDate: '2026-09-01',
  })
  await confirm(page)
  await expect(page.getByText('结束日期不得早于开始日期。')).toBeVisible()
  await page.getByRole('button', { name: '取消', exact: true }).click()

  await page.goto('/transfers')
  await save(page, '发起异动', {
    employeeId: '5',
    type: 'PROMOTE',
    targetPositionId: '3',
    reason: '浏览器验收晋升',
  })
  const supervisor = await browser.newPage({ baseURL: 'http://127.0.0.1:5174' })
  await login(supervisor, 'lead')
  await supervisor.goto('/transfers')
  await save(supervisor, '审批异动', { decision: 'APPROVE' }, '浏览器验收晋升')
  await page.reload()
  await expect(tableRow(page, '浏览器验收晋升')).toContainText('已批准')
  await supervisor.close()
})

test('两级请假、销假、工资核算和本人查看工资条', async ({ browser, page }) => {
  await login(page, 'employee')
  await page.goto('/leave-requests')
  await save(page, '提交请假', {
    startDate: '2026-07-02',
    endDate: '2026-07-03',
    reason: '浏览器验收请假',
  })
  await expect(tableRow(page, '浏览器验收请假')).toContainText('待经理初审')
  const manager = await browser.newPage({ baseURL: 'http://127.0.0.1:5174' })
  await login(manager, 'manager')
  await manager.goto('/leave-requests')
  await save(manager, '经理初审', { decision: 'APPROVE' }, '浏览器验收请假')
  await expect(tableRow(manager, '浏览器验收请假')).toContainText('待 HR 终审')
  const hr = await browser.newPage({ baseURL: 'http://127.0.0.1:5174' })
  await login(hr, 'hr')
  await hr.goto('/leave-requests')
  await save(hr, 'HR 终审', { decision: 'APPROVE' }, '浏览器验收请假')
  await expect(tableRow(hr, '浏览器验收请假')).toContainText('已批准')
  await save(
    hr,
    '返岗销假',
    { returnDate: '2026-07-03', note: '已返岗' },
    '浏览器验收请假',
  )
  await page.reload()
  await expect(tableRow(page, '浏览器验收请假')).toContainText('已关闭')

  await hr.goto('/calculate')
  await save(hr, '核算工资', {
    employeeId: '1',
    bonus: '500.00',
    socialInsurance: '300.00',
  })
  await expect(hr.getByText('已锁定', { exact: true })).toBeVisible()
  await expect(hr.getByText('8100.00', { exact: true })).toHaveCount(0)
  await edit(hr, '核算工资', { employeeId: '2' })
  const failed = hr.waitForResponse(
    (r) => r.url().endsWith('/salaries/calculate') && r.status() === 409,
  )
  await confirm(hr)
  await failed
  await expect(hr.getByRole('alert')).toContainText(/合同/)
  await page.goto('/salaries')
  await expect(tableRow(page, '8100.00')).toContainText('已锁定')
  await tableRow(page, '8100.00')
    .getByRole('button', { name: '查看工资条' })
    .click()
  await expect(page.locator('.details')).toContainText('8100.00')
  await manager.close()
  await hr.close()
})

test('绩效评分到申诉、培训报名到结业、统计和备份', async ({
  browser,
  page,
}) => {
  await login(page, 'manager')
  await page.goto('/performance')
  await save(page, '提交评分', {
    employeeId: '1',
    score: '86',
    comment: '浏览器验收绩效',
  })
  await expect(tableRow(page, '浏览器验收绩效')).toContainText('B')

  const employee = await browser.newPage({ baseURL: 'http://127.0.0.1:5174' })
  await login(employee, 'employee')
  await employee.goto('/performance')
  await save(
    employee,
    '提出申诉',
    { reason: '请复核季度记录' },
    '浏览器验收绩效',
  )
  await employee.goto('/trainings')
  await save(employee, '报名', {}, '入职安全与流程培训')

  const lead = await browser.newPage({ baseURL: 'http://127.0.0.1:5174' })
  await login(lead, 'lead')
  await lead.goto('/performance')
  await save(
    lead,
    '处理申诉',
    { decision: 'APPROVE', result: '季度记录已复核' },
    '浏览器验收绩效',
  )
  await expect(tableRow(lead, '浏览器验收绩效')).toContainText('季度记录已复核')

  const hr = await browser.newPage({ baseURL: 'http://127.0.0.1:5174' })
  await login(hr, 'hr')
  await hr.goto('/trainings')
  await tableRow(hr, '入职安全与流程培训')
    .getByRole('button', { name: '参训记录' })
    .click()
  await save(hr, '登记结业', { score: '92', certificateNo: 'TEST-2026-01' })
  await expect(hr.locator('.details')).toContainText('已结业')

  await page.goto('/attendance-report')
  await expect(tableRow(page, '研发部')).toBeVisible()
  await expect(tableRow(page, '行政部')).toHaveCount(0)
  await page.getByRole('button', { name: '查询', exact: true }).click()
  await expect(page.getByRole('button', { name: '下一页' })).toBeDisabled()
  await page.getByRole('button', { name: '退出', exact: true }).click()
  await expect(page).toHaveURL(/\/login$/)
  await login(page, 'admin')
  await page.goto('/backups')
  await save(page, '创建备份')
  await expect(async () => {
    await page.getByRole('button', { name: '刷新', exact: true }).click()
    await expect(tableRow(page, 'mock-backup')).toContainText('成功', {
      timeout: 350,
    })
  }).toPass({ timeout: 6_000 })
  await tableRow(page, 'mock-backup')
    .getByRole('button', { name: '查看状态' })
    .click()
  await expect(page.locator('.details').first()).toContainText('校验值')
  await employee.close()
  await lead.close()
  await hr.close()
})

test('AI 开启时查询、生成及审核，管理员查看候选 SQL', async ({ page }) => {
  await login(page, 'lead')
  await page.goto('/ai-query')
  await save(page, '发起查询', { question: '查询研发部第二季度绩效' })
  await expect(
    page.locator('.results pre').filter({ hasText: '只读查询模板演示' }),
  ).toBeVisible()
  await page.goto('/ai-suggestions')
  await save(page, '生成风险建议', { employeeId: '1' })
  await save(
    page,
    '审核建议',
    { decision: 'APPROVE', note: '已检查' },
    'REF-E001',
  )
  await expect(tableRow(page, 'REF-E001')).toContainText('已检查')
  await page.getByRole('button', { name: '退出', exact: true }).click()
  await expect(page).toHaveURL(/\/login$/)
  await login(page, 'admin')
  await page.goto('/ai-advice')
  await save(page, '请求建议', { mode: 'DDL', input: '测试表按月份筛选并排序' })
  await expect(
    page.locator('.results pre').filter({ hasText: '候选索引说明' }),
  ).toBeVisible()
})

test('AI 关闭时隐藏入口，核心页面仍可用', async ({ page }) => {
  const origin = 'http://127.0.0.1:5175'
  await login(page, 'lead', origin)
  await expect(
    page
      .getByRole('navigation', { name: '主导航' })
      .getByRole('link', { name: '自然语言查询' }),
  ).toHaveCount(0)
  await page.goto(origin + '/ai-query')
  await expect(page.getByRole('heading', { name: '无权访问' })).toBeVisible()
  await page.goto(origin + '/employees')
  await expect(tableRow(page, 'E001')).toBeVisible()
})

test('模型故障保留输入，备份失败状态可见', async ({ page }) => {
  const origin = 'http://127.0.0.1:5176'
  await login(page, 'lead', origin)
  await page.goto(origin + '/ai-query')
  await edit(page, '发起查询', { question: '查询研发部第二季度绩效' })
  await confirm(page)
  await expect(page.getByRole('alert')).toContainText(/重试/)
  await expect(control(page, 'question')).toHaveValue('查询研发部第二季度绩效')
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await page.getByRole('button', { name: '退出', exact: true }).click()
  await expect(page).toHaveURL(/\/login$/)
  await login(page, 'admin', origin)
  await page.goto(origin + '/backups')
  await save(page, '创建备份')
  await expect(async () => {
    await page.getByRole('button', { name: '刷新', exact: true }).click()
    await expect(tableRow(page, '失败')).toBeVisible({ timeout: 350 })
  }).toPass({ timeout: 6_000 })
})

test('工作概览使用接口记录数，预警入口带筛选并记录最近访问', async ({ page }) => {
  await login(page, 'hr')
  const warning = page.getByRole('link', { name: '60 天内到期合同 1' })
  await expect(warning).toBeVisible()
  await warning.click()
  await expect(page).toHaveURL(/\/contracts\?expiringSoon=true$/)
  await expect(page.locator('#filter-expiringSoon')).toHaveValue('true')
  await expect(tableRow(page, 'C2026-001')).toBeVisible()
  await page.getByRole('navigation', {name:'主导航'}).getByRole('link', {name:'工作概览'}).click()
  await expect(page.locator('.recent').getByRole('link', {name:'劳动合同'})).toBeVisible()
})
