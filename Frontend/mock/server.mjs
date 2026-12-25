import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import Ajv2020 from 'ajv/dist/2020.js'
import { CLOCK, accounts, rows, salaries } from './fixtures.mjs'

const contract = JSON.parse(
  readFileSync(new URL('../src/generated/contract.json', import.meta.url)),
)
const aiEnabled = process.env.MOCK_AI_ENABLED !== '0'
const modelFails = process.env.MOCK_AI_FAILURE === '1'
const backupFails = process.env.MOCK_BACKUP_FAILURE === '1'
const sandboxPassword = 'MockPass2026!'
const cookies = new Map()
const passwords = new Map()
const snapshots = new Map()
const formats = {
  date: /^\d{4}-\d{2}-\d{2}$/,
  'date-time':
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/,
}
const ajv = new Ajv2020({ strict: false, allErrors: true, formats })
const validators = new Map()
const opEntries = Object.entries(contract.operations).map(([key, value]) => {
  const [method, path] = key.split(' ')
  return {
    method,
    path,
    value,
    route: new RegExp('^' + path.replaceAll('{id}', '([1-9]\\d*)') + '$'),
  }
})
class Problem extends Error {
  constructor(status, code, message, fieldErrors = null) {
    super(message)
    Object.assign(this, { status, code, fieldErrors })
  }
}
function fail(status, code, message, fieldErrors) {
  throw new Problem(status, code, message, fieldErrors)
}
const conflict = (message) => fail(409, 'CONFLICT', message)
const missing = () => fail(404, 'NOT_FOUND', '记录不存在或不可见。')
const bad = (field, message) =>
  fail(400, 'VALIDATION_ERROR', message, [{ field, message }])
const findEmployee = (id) => rows.employees.find((e) => e.id === id)
const accountById = (id) => accounts.find((a) => a.id === id)
const money = (cents) => (cents / 100).toFixed(2)
const cents = (amount) => Math.round(Number(amount) * 100)
const nextId = (list) => Math.max(0, ...list.map((r) => r.id)) + 1
const now = () => new Date().toISOString()

function byOwner(role, user, employeeId) {
  if (role === 'EMPLOYEE') return employeeId === user.employeeId
  if (role === 'MANAGER')
    return findEmployee(employeeId)?.departmentId === user.departmentId
  return true
}
function current(account) {
  return {
    id: account.id,
    username: account.username,
    role: account.role,
    employeeId: account.employeeId,
    departmentId: findEmployee(account.employeeId)?.departmentId ?? null,
    aiEnabled,
  }
}
function validRow(list, id, scope = () => true) {
  const r = list.find((r) => r.id === id && scope(r))
  if (!r) missing()
  return r
}
function add(list, values) {
  const record = { id: nextId(list), ...values }
  list.push(record)
  return record
}
function audit(user, requestId, path, id) {
  add(rows['audit-logs'], {
    actorId: user.id,
    action: path.split('/').at(-1),
    resourceType: path.split('/')[1],
    resourceId: id ?? null,
    requestId,
    result: 'OK',
    createdAt: now(),
  })
}
function criteria(list, q, user) {
  const skip = new Set([
    'page',
    'size',
    'keyword',
    'departmentId',
    'expiringSoon',
    'month',
    'quarter',
  ])
  return list.filter((record) => {
    for (const [key, v] of q) {
      if (skip.has(key)) continue
      if (String(record[key]) !== v) return false
    }
    if (
      q.has('keyword') &&
      ![record.name, record.employeeNo].some((s) =>
        String(s ?? '').includes(q.get('keyword')),
      )
    )
      return false
    if (
      q.has('departmentId') &&
      String(
        record.departmentId ?? findEmployee(record.employeeId)?.departmentId,
      ) !== q.get('departmentId')
    )
      return false
    if (q.get('expiringSoon') === 'true' && !record.expiresSoon) return false
    if (
      q.has('month') &&
      String(record.month ?? record.workDate?.slice(0, 7)) !== q.get('month')
    )
      return false
    if (q.has('quarter') && record.quarter !== q.get('quarter')) return false
    return true
  })
}
function paginate(records, q) {
  const number = (key, otherwise, max) => {
    const v = q.get(key)
    if (v === null) return otherwise
    const n = Number(v)
    if (!Number.isSafeInteger(n) || n < 1 || n > max) bad(key, '分页参数无效。')
    return n
  }
  const page = number('page', 1, Number.MAX_SAFE_INTEGER)
  const size = number('size', 20, 100)
  const items = records.slice((page - 1) * size, page * size)
  return { items, page, size, total: records.length }
}
function directory(user) {
  const option = (r, code) => ({ id: r.id, code: r[code], name: r.name })
  return {
    departments: rows.departments
      .filter((r) => r.status === 'ACTIVE')
      .map((r) => option(r, 'code')),
    positions: rows.positions
      .filter((r) => r.status === 'ACTIVE')
      .map((r) => option(r, 'code')),
    employees: rows.employees
      .filter((r) => r.status !== 'LEFT' && byOwner(user.role, user, r.id))
      .map((r) => option(r, 'employeeNo')),
  }
}
function sessionKey(request) {
  return request.headers.cookie
    ?.split(';')
    .map((v) => v.trim())
    .find((v) => v.startsWith('HRSID='))
    ?.slice(6)
}
function newSession(res, id = null) {
  const key = randomUUID(),
    state = { id, token: randomUUID() }
  cookies.set(key, state)
  res.setHeader(
    'Set-Cookie',
    'HRSID=' + key + '; HttpOnly; SameSite=Lax; Path=/',
  )
  return state
}
function clearAccountSessions(id) {
  for (const [key, state] of cookies) if (state.id === id) cookies.delete(key)
}
async function readBody(req) {
  let text = ''
  for await (const chunk of req) {
    text += chunk
    if (text.length > 32000) bad('body', '请求体过大。')
  }
  if (!text) return undefined
  try {
    return JSON.parse(text)
  } catch {
    bad('body', '需要合法 JSON。')
  }
}
function validate(operation, body) {
  if (!operation.value.body) return
  if (!validators.has(operation.path + operation.method)) {
    validators.set(
      operation.path + operation.method,
      ajv.compile({
        ...operation.value.body,
        components: { schemas: contract.schemas },
      }),
    )
  }
  const check = validators.get(operation.path + operation.method)
  if (!check(body)) {
    const errors = check.errors.map((e) => ({
      field:
        e.params.missingProperty ?? e.instancePath.split('/').at(-1) ?? 'body',
      message:
        e.keyword === 'required' ? '此字段必填。' : '格式或数值不符合要求。',
    }))
    fail(400, 'VALIDATION_ERROR', '请检查表单字段。', errors)
  }
}
function employeeScope(u) {
  return (r) => byOwner(u.role, u, r.employeeId)
}
function dateRange(b) {
  if (b.startDate > b.endDate) bad('endDate', '结束日期不得早于开始日期。')
}
function ensureEmployee(id, u) {
  if (!findEmployee(id) || !byOwner(u.role, u, id)) missing()
}
function period(from, to) {
  const days = []
  for (let time = Date.parse(from); time <= Date.parse(to); time += 86400000)
    days.push(new Date(time).toISOString().slice(0, 10))
  return days
}
function grade(score) {
  return score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 60 ? 'C' : 'D'
}
function decision(b) {
  return b.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED'
}
function report(kind, q, u) {
  const departments = rows.departments.filter(
    (d) => u.role !== 'MANAGER' || u.departmentId === d.id,
  )
  return departments
    .filter(
      (d) => !q.has('departmentId') || Number(q.get('departmentId')) === d.id,
    )
    .map((d) => {
      const key = { departmentId: d.id, departmentName: d.name }
      const month = q.get('month'),
        quarter = q.get('quarter')
      if (kind === 'payroll') {
        const list = rows.salaries.filter(
          (s) => s.departmentId === d.id && s.month === month,
        )
        const allowed = u.role === 'HR_LEAD' || list.length >= 5,
          sum = list.reduce((n, s) => n + cents(s.netSalary), 0)
        const bands = [
          [0, 500000, '0–4,999.99'],
          [500000, 1000000, '5,000–9,999.99'],
          [1000000, 1500000, '10,000–14,999.99'],
          [1500000, Infinity, '15,000 以上'],
        ]
        return {
          ...key,
          month,
          employeeCount: list.length,
          totalNet: allowed ? money(sum) : null,
          averageNet:
            allowed && list.length
              ? money(Math.round(sum / list.length))
              : null,
          distribution: allowed
            ? bands.map(([min, max, label]) => ({
                label,
                employeeCount: list.filter(
                  (s) => cents(s.netSalary) >= min && cents(s.netSalary) < max,
                ).length,
              }))
            : null,
        }
      }
      if (kind === 'attendance') {
        const list = rows.attendance.filter(
          (r) =>
            findEmployee(r.employeeId)?.departmentId === d.id &&
            r.workDate.startsWith(month),
        )
        const count = (status) => list.filter((r) => r.status === status).length
        return {
          ...key,
          month,
          presentDays: count('PRESENT'),
          lateDays: count('LATE'),
          absentDays: count('ABSENT'),
          leaveDays: count('LEAVE'),
          attendanceRate: list.length
            ? (count('PRESENT') + count('LATE')) / list.length
            : null,
        }
      }
      if (kind === 'performance') {
        const list = rows.performance.filter(
          (r) =>
            findEmployee(r.employeeId)?.departmentId === d.id &&
            r.quarter === quarter,
        )
        return {
          ...key,
          quarter,
          ...Object.fromEntries(
            ['A', 'B', 'C', 'D'].map((g) => [
              'grade' + g,
              list.filter((r) => r.grade === g).length,
            ]),
          ),
        }
      }
      const employees = rows.employees.filter((e) => e.departmentId === d.id)
      const openingHeadcount = employees.filter(
        (e) =>
          e.hireDate <= month + '-01' &&
          (!e.leftDate || e.leftDate >= month + '-01'),
      ).length
      const departures = employees.filter((e) =>
        e.leftDate?.startsWith(month),
      ).length
      return {
        ...key,
        month,
        openingHeadcount,
        departures,
        turnoverRate: openingHeadcount ? departures / openingHeadcount : null,
      }
    })
}

function readResource(key, id, action, q, user) {
  if (key === 'directory') return directory(user)
  if (key === 'reports') return paginate(report(action, q, user), q)
  if (key === 'trainings' && action === 'enrollments') {
    validRow(rows.trainings, id)
    return paginate(
      rows.enrollments.filter(
        (r) => r.trainingId === id && byOwner(user.role, user, r.employeeId),
      ),
      q,
    )
  }
  const list = key === 'accounts' ? accounts : rows[key]
  const visible =
    key === 'employees'
      ? (r) => byOwner(user.role, user, r.id)
      : [
            'contracts',
            'transfers',
            'attendance',
            'leave-requests',
            'salaries',
            'performance',
          ].includes(key)
        ? employeeScope(user)
        : () => true
  if (id) return validRow(list, id, visible)
  let records = list.filter(visible)
  if (key === 'trainings') {
    records = records
      .map((r) => ({
        ...r,
        enrolled: rows.enrollments.some(
          (e) => e.trainingId === r.id && e.employeeId === user.employeeId,
        ),
      }))
      .filter(
        (r) => user.role !== 'EMPLOYEE' || r.status === 'OPEN' || r.enrolled,
      )
  }
  return paginate(
    criteria(records, q, user)
      .slice()
      .sort((a, b) => b.id - a.id),
    q,
  )
}
function checkPosition(id, salary) {
  const position = rows.positions.find(
    (p) => p.id === id && p.status === 'ACTIVE',
  )
  if (!position) conflict('职位不可用。')
  const total = cents(salary.basicSalary) + cents(salary.positionSalary)
  if (total < cents(position.minSalary) || total > cents(position.maxSalary))
    conflict('薪资超出职位区间。')
}
function writeOrganization(key, id, b) {
  const list = rows[key]
  const old = id ? validRow(list, id) : null
  const values = { ...old, ...b }
  if (
    key === 'positions' &&
    Number(values.minSalary) > Number(values.maxSalary)
  )
    bad('maxSalary', '最高工资不得低于最低工资。')
  if (key === 'departments') {
    for (let parent = values.parentId; parent;) {
      if (parent === id) conflict('部门层级不得形成环。')
      parent = validRow(rows.departments, parent).parentId
    }
    if (values.managerId && findEmployee(values.managerId)?.departmentId !== id)
      conflict('负责人须属于当前部门。')
    if (
      values.status === 'INACTIVE' &&
      (rows.departments.some(
        (d) => d.parentId === id && d.status === 'ACTIVE',
      ) ||
        rows.employees.some(
          (e) => e.departmentId === id && e.status !== 'LEFT',
        ))
    )
      conflict('部门仍有启用子部门或在岗员工。')
  }
  if (
    key === 'positions' &&
    values.status === 'INACTIVE' &&
    rows.employees.some((e) => e.positionId === id && e.status !== 'LEFT')
  )
    conflict('职位仍有在岗员工。')
  if (old) return Object.assign(old, b)
  if (list.some((r) => r.code === b.code)) conflict('编码已存在。')
  return add(list, {
    ...(key === 'departments' ? { parentId: null, managerId: null } : {}),
    status: 'ACTIVE',
    ...b,
  })
}
function writeTransfer(id, b, user) {
  if (!id) {
    const employeeId = user.role === 'EMPLOYEE' ? user.employeeId : b.employeeId
    ensureEmployee(employeeId, user)
    if (user.role === 'EMPLOYEE' && b.type !== 'RESIGN')
      fail(403, 'FORBIDDEN', '员工仅能提交本人离职。')
    if (
      user.role === 'MANAGER' &&
      !['CONFIRM', 'MOVE', 'PROMOTE'].includes(b.type)
    )
      fail(403, 'FORBIDDEN', '经理无权发起该异动。')
    if (b.type === 'CONFIRM' && findEmployee(employeeId).status !== 'PROBATION')
      conflict('员工不在试用期。')
    const transfer = add(rows.transfers, {
      employeeId,
      type: b.type,
      reason: b.reason,
      status: 'PENDING',
      effectiveDate: null,
      targetDepartmentId: b.targetDepartmentId ?? null,
      targetPositionId: b.targetPositionId ?? null,
      reviewNote: null,
    })
    snapshots.set(transfer.id, {
      basicSalary: b.newBasicSalary,
      positionSalary: b.newPositionSalary,
    })
    return transfer
  }
  const t = validRow(rows.transfers, id)
  if (t.status !== 'PENDING') conflict('异动已处理。')
  const e = findEmployee(t.employeeId)
  if (b.decision === 'APPROVE') {
    if (t.type === 'RESIGN') {
      if (!b.handoverConfirmed) bad('handoverConfirmed', '需确认交接。')
      e.status = 'LEFT'
      e.leftDate = CLOCK
      accounts
        .filter((a) => a.employeeId === e.id)
        .forEach((a) => {
          a.enabled = false
          clearAccountSessions(a.id)
        })
    }
    if (t.type === 'CONFIRM') {
      if (e.status !== 'PROBATION') conflict('员工不在试用期。')
      e.status = 'ACTIVE'
    }
    if (t.targetDepartmentId) {
      if (
        !rows.departments.some(
          (r) => r.id === t.targetDepartmentId && r.status === 'ACTIVE',
        )
      )
        conflict('目标部门不可用。')
    }
    const nextPosition = t.targetPositionId ?? e.positionId
    const previous = salaries.get(e.id)
    const change = snapshots.get(id) ?? {}
    const nextSalary = {
      basicSalary: change.basicSalary ?? previous.basicSalary,
      positionSalary: change.positionSalary ?? previous.positionSalary,
    }
    if (t.type !== 'RESIGN') checkPosition(nextPosition, nextSalary)
    if (t.targetDepartmentId) e.departmentId = t.targetDepartmentId
    e.positionId = nextPosition
    salaries.set(e.id, nextSalary)
    t.effectiveDate = CLOCK
  }
  return Object.assign(t, { status: decision(b), reviewNote: b.note ?? null })
}
function writeLeave(id, action, b, user) {
  if (!id) {
    dateRange(b)
    if (Date.parse(b.endDate) - Date.parse(b.startDate) > 30 * 86400000)
      bad('endDate', '请假最多 31 天。')
    const managerId = rows.departments.find(
      (d) => d.id === user.departmentId,
    )?.managerId
    if (!managerId) conflict('当前部门未配置经理。')
    if (
      rows['leave-requests'].some(
        (r) =>
          r.employeeId === user.employeeId &&
          ['PENDING_MANAGER', 'PENDING_HR', 'APPROVED'].includes(r.status) &&
          r.startDate <= b.endDate &&
          b.startDate <= r.endDate,
      )
    )
      conflict('日期与已有请假重叠。')
    return add(rows['leave-requests'], {
      employeeId: user.employeeId,
      ...b,
      status: 'PENDING_MANAGER',
      managerId,
      hrId: null,
      returnDate: null,
    })
  }
  const r = validRow(rows['leave-requests'], id, employeeScope(user))
  if (
    r.employeeId === user.employeeId &&
    ['manager-review', 'hr-review'].includes(action)
  )
    fail(403, 'FORBIDDEN', '不能审批本人申请。')
  if (action === 'manager-review' && r.status === 'PENDING_MANAGER') {
    if (r.managerId !== user.employeeId) missing()
    r.status = b.decision === 'APPROVE' ? 'PENDING_HR' : 'REJECTED'
  } else if (action === 'hr-review' && r.status === 'PENDING_HR') {
    r.hrId = user.id
    r.status = decision(b)
    if (r.status === 'APPROVED') {
      for (const workDate of period(r.startDate, r.endDate)) {
        const found = rows.attendance.find(
          (a) => a.employeeId === r.employeeId && a.workDate === workDate,
        )
        const values = {
          employeeId: r.employeeId,
          workDate,
          status: 'LEAVE',
          leaveRequestId: r.id,
        }
        if (found) {
          attendanceBackup.set(found.id, found.status)
          Object.assign(found, values)
        } else
          add(rows.attendance, { ...values, checkInAt: null, checkOutAt: null })
      }
    }
  } else if (
    action === 'cancel' &&
    ['PENDING_MANAGER', 'PENDING_HR'].includes(r.status)
  ) {
    r.status = 'CANCELLED'
  } else if (action === 'close' && r.status === 'APPROVED') {
    if (
      b.returnDate < r.startDate ||
      Date.parse(b.returnDate) > Date.parse(r.endDate) + 86400000
    )
      bad('returnDate', '返岗日期超出请假区间。')
    r.status = 'CLOSED'
    r.returnDate = b.returnDate
    rows.attendance = rows.attendance.filter((a) => {
      if (a.leaveRequestId !== r.id || a.workDate < b.returnDate) return true
      if (!attendanceBackup.has(a.id)) return false
      a.status = attendanceBackup.get(a.id)
      a.leaveRequestId = null
      attendanceBackup.delete(a.id)
      return true
    })
  } else conflict('申请当前状态不能执行该操作。')
  return r
}
const attendanceBackup = new Map()

function writeBusiness(key, id, action, b, user) {
  if (key === 'departments' || key === 'positions')
    return writeOrganization(key, id, b)
  if (key === 'employees') {
    if (id) return Object.assign(validRow(rows.employees, id), { name: b.name })
    if (rows.employees.some((e) => e.employeeNo === b.employeeNo))
      conflict('工号已存在。')
    if (
      !rows.departments.some(
        (d) => d.id === b.departmentId && d.status === 'ACTIVE',
      )
    )
      conflict('部门不可用。')
    checkPosition(b.positionId, b)
    const { idNumber, basicSalary, positionSalary, ...publicFields } = b
    const e = add(rows.employees, {
      ...publicFields,
      status: 'PROBATION',
      leftDate: null,
      maskedIdNumber: idNumber.slice(0, 4) + '**********' + idNumber.slice(-4),
    })
    salaries.set(e.id, { basicSalary, positionSalary })
    add(rows.transfers, {
      employeeId: e.id,
      type: 'ONBOARD',
      status: 'APPROVED',
      effectiveDate: e.hireDate,
      targetDepartmentId: e.departmentId,
      targetPositionId: e.positionId,
      reason: '入职建档',
      reviewNote: null,
    })
    return e
  }
  if (key === 'contracts') {
    dateRange(b)
    const old = id ? validRow(rows.contracts, id) : null,
      employeeId = old?.employeeId ?? b.employeeId
    ensureEmployee(employeeId, user)
    if (
      rows.contracts.some(
        (r) =>
          r.contractNo === b.contractNo ||
          (r.employeeId === employeeId &&
            r.status === 'SIGNED' &&
            r.startDate <= b.endDate &&
            b.startDate <= r.endDate),
      )
    )
      conflict('合同编号重复或合同区间重叠。')
    if (old) old.expiresSoon = false
    return add(rows.contracts, {
      ...b,
      employeeId,
      status: 'SIGNED',
      previousContractId: old?.id ?? null,
      expiresSoon:
        b.endDate >= CLOCK &&
        (Date.parse(b.endDate) - Date.parse(CLOCK)) / 86400000 <= 60,
    })
  }
  if (key === 'transfers') return writeTransfer(id, b, user)
  if (key === 'leave-requests') return writeLeave(id, action, b, user)
  if (key === 'attendance') {
    ensureEmployee(b.employeeId, user)
    const old = rows.attendance.find(
      (r) => r.employeeId === b.employeeId && r.workDate === b.workDate,
    )
    const values = {
      employeeId: b.employeeId,
      workDate: b.workDate,
      checkInAt: b.checkInAt ?? null,
      checkOutAt: b.checkOutAt ?? null,
      status: old?.leaveRequestId ? 'LEAVE' : b.baseStatus,
      leaveRequestId: old?.leaveRequestId ?? null,
    }
    if (old?.leaveRequestId) attendanceBackup.set(old.id, b.baseStatus)
    return old ? Object.assign(old, values) : add(rows.attendance, values)
  }
  if (key === 'salaries') {
    ensureEmployee(b.employeeId, user)
    if (b.month >= CLOCK.slice(0, 7)) bad('month', '只核算已结束月份。')
    if (
      rows.salaries.some(
        (r) => r.employeeId === b.employeeId && r.month === b.month,
      )
    )
      conflict('本月工资已锁定。')
    const last = new Date(
      Date.UTC(Number(b.month.slice(0, 4)), Number(b.month.slice(5)), 0),
    )
      .toISOString()
      .slice(0, 10)
    const e = findEmployee(b.employeeId)
    const cutoff = e.leftDate && e.leftDate < last ? e.leftDate : last
    if (
      e.hireDate > cutoff ||
      cutoff.slice(0, 7) !== b.month ||
      !rows.contracts.some(
        (c) =>
          c.employeeId === e.id &&
          c.status === 'SIGNED' &&
          c.startDate <= cutoff &&
          c.endDate >= cutoff,
      )
    )
      fail(409, 'CONTRACT_REQUIRED', '核算截点没有符合条件的合同。')
    const amounts = salaries.get(e.id)
    const absent = rows.attendance.filter(
      (r) =>
        r.employeeId === e.id &&
        r.workDate.startsWith(b.month) &&
        r.status === 'ABSENT',
    ).length
    const deduction = absent * 10000 + cents(b.otherDeduction)
    const net =
      cents(amounts.basicSalary) +
      cents(amounts.positionSalary) +
      cents(b.bonus) -
      deduction -
      cents(b.socialInsurance)
    if (net < 0) bad('otherDeduction', '实发金额不得为负。')
    const record = add(rows.salaries, {
      employeeId: e.id,
      departmentId: e.departmentId,
      positionId: e.positionId,
      month: b.month,
      ...amounts,
      bonus: b.bonus,
      deduction: money(deduction),
      socialInsurance: b.socialInsurance,
      netSalary: money(net),
      status: 'LOCKED',
    })
    return {
      id: record.id,
      employeeId: record.employeeId,
      month: record.month,
      status: record.status,
    }
  }
  if (key === 'performance') {
    if (!id) {
      ensureEmployee(b.employeeId, user)
      const r = rows.performance.find(
        (r) => r.employeeId === b.employeeId && r.quarter === b.quarter,
      )
      if (r && r.appealStatus !== 'NONE')
        conflict('已有申诉记录，原评分不可改。')
      const values = {
        ...b,
        grade: grade(b.score),
        appealStatus: 'NONE',
        appealReason: null,
        appealResult: null,
      }
      return r ? Object.assign(r, values) : add(rows.performance, values)
    }
    const r = validRow(rows.performance, id, employeeScope(user))
    if (action === 'appeal' && r.appealStatus === 'NONE')
      return Object.assign(r, {
        appealStatus: 'PENDING',
        appealReason: b.reason,
      })
    if (action === 'appeal-review' && r.appealStatus === 'PENDING')
      return Object.assign(r, {
        appealStatus: decision(b),
        appealResult: b.result,
      })
    conflict('绩效申诉状态已变化。')
  }
  if (key === 'trainings') {
    if (action === 'enrollments') {
      const training = validRow(rows.trainings, id)
      if (
        training.status !== 'OPEN' ||
        rows.enrollments.some(
          (e) => e.employeeId === user.employeeId && e.trainingId === id,
        )
      )
        conflict('培训已关闭或已经报名。')
      return add(rows.enrollments, {
        trainingId: id,
        employeeId: user.employeeId,
        status: 'ENROLLED',
        score: null,
        certificateNo: null,
      })
    }
    const r = id ? validRow(rows.trainings, id) : null
    dateRange({ ...r, ...b })
    if (!id && rows.trainings.some((t) => t.code === b.code))
      conflict('培训编号已存在。')
    const result = r
      ? Object.assign(r, b)
      : add(rows.trainings, { ...b, status: 'OPEN' })
    return { ...result, enrolled: false }
  }
  if (key === 'enrollments') {
    const r = validRow(rows.enrollments, id)
    if (r.status !== 'ENROLLED') conflict('已结业。')
    return Object.assign(r, { ...b, status: 'COMPLETED' })
  }
  if (key === 'accounts') {
    if (!id) {
      if (
        accounts.some(
          (a) =>
            a.username === b.username ||
            (b.employeeId !== null && a.employeeId === b.employeeId),
        )
      )
        conflict('用户名或员工绑定已存在。')
      const { password, ...values } = b
      const r = add(accounts, { ...values, enabled: true })
      passwords.set(r.id, password)
      return r
    }
    const r = validRow(accounts, id)
    if (action === 'reset-password') {
      passwords.set(r.id, b.newPassword)
      clearAccountSessions(r.id)
      return undefined
    }
    if (
      r.enabled &&
      r.role === 'ADMIN' &&
      (b.enabled === false || (b.role && b.role !== 'ADMIN')) &&
      accounts.filter((a) => a.enabled && a.role === 'ADMIN').length === 1
    )
      conflict('须保留至少一个启用的管理员。')
    if (
      b.employeeId != null &&
      accounts.some((a) => a.id !== r.id && a.employeeId === b.employeeId)
    )
      conflict('该员工已有账号。')
    Object.assign(r, b)
    clearAccountSessions(r.id)
    return r
  }
  if (key === 'backups') {
    const r = add(rows.backups, {
      status: 'PENDING',
      fileName: null,
      sizeBytes: null,
      checksum: null,
      createdAt: now(),
      finishedAt: null,
    })
    setTimeout(() => {
      r.status = 'RUNNING'
    }, 350).unref()
    setTimeout(() => {
      Object.assign(
        r,
        backupFails
          ? { status: 'FAILED', finishedAt: now() }
          : {
              status: 'SUCCEEDED',
              fileName: `mock-backup-${r.id}.sql`,
              sizeBytes: 10240,
              checksum: '0'.repeat(64),
              finishedAt: now(),
            },
      )
    }, 1100).unref()
    return r
  }
  missing()
}

const usage = {
  model: 'contract-mock',
  promptVersion: 'mock-v1',
  elapsedMs: 10,
  tokens: null,
}
function writeAi(path, id, b, user) {
  if (modelFails) fail(503, 'AI_UNAVAILABLE', '模拟模型暂不可用，请稍后重试。')
  if (path === '/ai/query')
    return {
      sqlTemplate: '/* 只读查询模板演示 */',
      rows: [
        {
          employeeRef: 'REF-E001',
          departmentCode: 'RND',
          quarter: '2026-Q2',
          grade: 'B',
          yearsOfService: 0.5,
        },
      ],
      usage,
    }
  if (path === '/ai/sql-advice')
    return {
      explanation:
        '核对筛选列与排序列上的组合索引，再用 EXPLAIN 比较执行计划。',
      suggestedSql: '/* 候选索引说明，仅供人工审阅 */',
      usage,
    }
  if (path === '/ai/risks') {
    ensureEmployee(b.employeeId, user)
    const employeeRef = 'REF-' + findEmployee(b.employeeId).employeeNo
    if (
      rows['ai/suggestions'].some(
        (r) => r.employeeRef === employeeRef && r.month === b.month,
      )
    )
      conflict('该员工当月已有建议。')
    return add(rows['ai/suggestions'], {
      employeeRef,
      month: b.month,
      riskScore: 40,
      signals: ['出勤波动'],
      recommendation: '建议主管核对排班和考勤记录。',
      status: 'PENDING',
      reviewedBy: null,
      reviewNote: null,
    })
  }
  const r = validRow(rows['ai/suggestions'], id)
  if (r.status !== 'PENDING') conflict('已处理该建议。')
  return Object.assign(r, {
    status: decision(b),
    reviewedBy: user.id,
    reviewNote: b.note ?? null,
  })
}

function successStatus(path, method) {
  if (
    [
      '/auth/logout',
      '/auth/change-password',
      '/accounts/{id}/reset-password',
    ].includes(path)
  )
    return 204
  if (path === '/backups' && method === 'POST') return 202
  if (
    method === 'POST' &&
    [
      '/departments',
      '/positions',
      '/employees',
      '/contracts',
      '/contracts/{id}/renew',
      '/transfers',
      '/leave-requests',
      '/salaries/calculate',
      '/trainings',
      '/trainings/{id}/enrollments',
      '/accounts',
      '/ai/risks',
    ].includes(path)
  )
    return 201
  return 200
}
function serveResponse(res, id, status, code, message, data) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Request-Id', id)
  res.writeHead(status)
  res.end(
    status === 204
      ? undefined
      : JSON.stringify({ code, message, data: data ?? null, requestId: id }),
  )
}
const app = createServer(async (req, res) => {
  const rid = randomUUID()
  const reply = (data, status = 200) =>
    serveResponse(res, rid, status, 'OK', '', data)
  try {
    const url = new URL(req.url, 'http://localhost')
    const path = url.pathname.slice(7)
    if (!url.pathname.startsWith('/api/v1/')) missing()
    const method = req.method
    const op = opEntries.find((o) => o.method === method && o.route.test(path))
    if (!op) missing()
    const id = Number(op.route.exec(path)?.[1]) || null
    if (id && !Number.isSafeInteger(id)) bad('id', '无效编号。')
    const key = sessionKey(req),
      state = cookies.get(key)
    const account = state?.id ? accountById(state.id) : null
    if (path === '/health') return reply({ status: 'UP' })
    if (path === '/auth/csrf')
      return reply({ token: (state || newSession(res)).token })
    if (path !== '/auth/login' && !account?.enabled)
      fail(401, 'UNAUTHENTICATED', '登录已失效，请重新登录。')
    if (
      method !== 'GET' &&
      (!state || req.headers['x-csrf-token'] !== state.token)
    )
      fail(403, 'FORBIDDEN', '会话校验已失效，请重新登录。')
    if (op.value.roles && !op.value.roles.includes(account.role))
      fail(403, 'FORBIDDEN', '当前角色无权执行此操作。')
    if (path.startsWith('/ai/') && !aiEnabled)
      fail(503, 'AI_DISABLED', 'AI 功能当前关闭。')
    const body = method === 'GET' ? undefined : await readBody(req)
    validate(op, body)
    if (path === '/auth/login') {
      const entry = accounts.find(
        (a) => a.username === body.username && a.enabled,
      )
      if (
        !entry ||
        body.password !== (passwords.get(entry.id) ?? sandboxPassword)
      )
        fail(401, 'UNAUTHENTICATED', '用户名或密码错误。')
      cookies.delete(key)
      newSession(res, entry.id)
      return reply(current(entry))
    }
    const user = current(account)
    if (path === '/auth/me') return reply(user)
    if (path === '/auth/logout') {
      cookies.delete(key)
      res.setHeader(
        'Set-Cookie',
        'HRSID=; Max-Age=0; HttpOnly; SameSite=Lax; Path=/',
      )
      return reply(undefined, 204)
    }
    if (path === '/auth/change-password') {
      if (
        body.currentPassword !== (passwords.get(account.id) ?? sandboxPassword)
      )
        bad('currentPassword', '旧密码不正确。')
      passwords.set(account.id, body.newPassword)
      clearAccountSessions(account.id)
      return reply(undefined, 204)
    }
    for (const field of op.value.query)
      if (field.required && !url.searchParams.get(field.name))
        bad(field.name, '筛选项必填。')
    const [, resource, second, third] = path.split('/')
    const bucket = resource === 'ai' ? 'ai/suggestions' : resource
    const action = third ?? (!id ? second : undefined)
    if (method === 'GET')
      return reply(readResource(bucket, id, action, url.searchParams, user))
    const result =
      resource === 'ai'
        ? writeAi(op.path, id, body, user)
        : writeBusiness(bucket, id, action, body, user)
    audit(user, rid, op.path, result?.id ?? id)
    return reply(result, successStatus(op.path, method))
  } catch (error) {
    if (error instanceof Problem)
      serveResponse(
        res,
        rid,
        error.status,
        error.code,
        error.message,
        error.fieldErrors ? { fieldErrors: error.fieldErrors } : null,
      )
    else {
      console.error(rid, error)
      serveResponse(
        res,
        rid,
        500,
        'INTERNAL_ERROR',
        'Mock 内部错误，请按请求号检查。',
        null,
      )
    }
  }
})
const port = Number(process.env.MOCK_PORT || 8082)
app.listen(port, '127.0.0.1', () =>
  console.log(
    `合同 Mock：http://127.0.0.1:${port}，业务时钟 ${CLOCK}，AI ${aiEnabled ? '开启' : '关闭'}`,
  ),
)
