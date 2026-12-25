import { permits, type Row, type User } from './contract'

export type Action = {
  label: string
  method: 'GET' | 'POST' | 'PATCH' | 'PUT'
  path: string
  when?: (row: Row, user: User) => boolean
}
export type Resource = {
  title: string
  group: string
  description: string
  path?: string
  route: string
  columns?: string[]
  primary?: Action[]
  row?: Action[]
}
const action = (
  label: string,
  method: Action['method'],
  path: string,
  when?: Action['when'],
): Action => ({ label, method, path, when })
const status =
  (...values: string[]) =>
  (row: Row) =>
    values.includes(String(row.status))
const groupOrg = '组织与人事',
  groupPay = '考勤与薪酬',
  groupTalent = '人才发展',
  groupReports = '统计报表',
  groupAdmin = '系统管理',
  groupAI = 'AI 辅助'
export const resources: Resource[] = [
  {
    title: '部门树',
    group: groupOrg,
    description: '查看组织层级、负责人和启用状态。',
    path: '/departments',
    route: 'departments',
    columns: ['name', 'code', 'parentId', 'managerId', 'status'],
    primary: [action('新增部门', 'POST', '/departments')],
    row: [action('编辑部门', 'PATCH', '/departments/{id}')],
  },
  {
    title: '职位管理',
    group: groupOrg,
    description: '维护职位、职级与薪资区间。',
    path: '/positions',
    route: 'positions',
    columns: ['name', 'code', 'grade', 'minSalary', 'maxSalary', 'status'],
    primary: [action('新增职位', 'POST', '/positions')],
    row: [action('编辑职位', 'PATCH', '/positions/{id}')],
  },
  {
    title: '员工档案',
    group: groupOrg,
    description: '按工号、姓名和部门检索员工，查看合同与异动。',
    path: '/employees',
    route: 'employees',
    columns: [
      'employeeNo',
      'name',
      'departmentId',
      'positionId',
      'hireDate',
      'status',
    ],
    primary: [action('入职建档', 'POST', '/employees')],
    row: [
      action('查看档案', 'GET', '/employees/{id}'),
      action('编辑档案', 'PATCH', '/employees/{id}'),
    ],
  },
  {
    title: '劳动合同',
    group: groupOrg,
    description: '查询在册合同及 60 天内到期预警。',
    path: '/contracts',
    route: 'contracts',
    columns: [
      'contractNo',
      'employeeId',
      'startDate',
      'endDate',
      'status',
      'expiresSoon',
    ],
    primary: [action('签订合同', 'POST', '/contracts')],
    row: [action('续签', 'POST', '/contracts/{id}/renew', status('SIGNED'))],
  },
  {
    title: '人事异动',
    group: groupOrg,
    description: '跟踪转正、调动、晋升、调薪和离职申请。',
    path: '/transfers',
    route: 'transfers',
    columns: [
      'employeeId',
      'type',
      'status',
      'effectiveDate',
      'targetDepartmentId',
      'targetPositionId',
      'reason',
    ],
    primary: [action('发起异动', 'POST', '/transfers')],
    row: [
      action('审批异动', 'POST', '/transfers/{id}/review', status('PENDING')),
    ],
  },
  {
    title: '月度考勤',
    group: groupPay,
    description: '按业务月份查询打卡记录和请假覆盖。',
    path: '/attendance',
    route: 'attendance',
    columns: [
      'employeeId',
      'workDate',
      'checkInAt',
      'checkOutAt',
      'status',
      'leaveRequestId',
    ],
    primary: [action('登记考勤', 'PUT', '/attendance')],
    row: [action('修订考勤', 'PUT', '/attendance')],
  },
  {
    title: '请假与销假',
    group: groupPay,
    description: '申请、初审、终审及返岗销假。',
    path: '/leave-requests',
    route: 'leave-requests',
    columns: [
      'employeeId',
      'startDate',
      'endDate',
      'reason',
      'status',
      'returnDate',
    ],
    primary: [action('提交请假', 'POST', '/leave-requests')],
    row: [
      action(
        '经理初审',
        'POST',
        '/leave-requests/{id}/manager-review',
        (r, u) =>
          r.status === 'PENDING_MANAGER' && r.employeeId !== u.employeeId,
      ),
      action(
        'HR 终审',
        'POST',
        '/leave-requests/{id}/hr-review',
        (r, u) => r.status === 'PENDING_HR' && r.employeeId !== u.employeeId,
      ),
      action(
        '撤回申请',
        'POST',
        '/leave-requests/{id}/cancel',
        (r, u) =>
          status('PENDING_MANAGER', 'PENDING_HR')(r) &&
          r.employeeId === u.employeeId,
      ),
      action(
        '返岗销假',
        'POST',
        '/leave-requests/{id}/close',
        status('APPROVED'),
      ),
    ],
  },
  {
    title: '工资核算',
    group: groupPay,
    description: '对已结束月份核算工资。回执仅显示单据编号与锁定状态。',
    route: 'calculate',
    primary: [action('核算工资', 'POST', '/salaries/calculate')],
  },
  {
    title: '工资条',
    group: groupPay,
    description: '按权限查看已锁定的工资单。',
    path: '/salaries',
    route: 'salaries',
    columns: [
      'employeeId',
      'month',
      'basicSalary',
      'positionSalary',
      'netSalary',
      'status',
    ],
    row: [action('查看工资条', 'GET', '/salaries/{id}')],
  },
  {
    title: '绩效评定',
    group: groupTalent,
    description: '季度评分、员工申诉与主管处理。',
    path: '/performance',
    route: 'performance',
    columns: [
      'employeeId',
      'quarter',
      'score',
      'grade',
      'comment',
      'appealStatus',
      'appealResult',
    ],
    primary: [action('提交评分', 'PUT', '/performance')],
    row: [
      action(
        '修订评分',
        'PUT',
        '/performance',
        (r) => r.appealStatus === 'NONE',
      ),
      action(
        '提出申诉',
        'POST',
        '/performance/{id}/appeal',
        (r) => r.appealStatus === 'NONE',
      ),
      action(
        '处理申诉',
        'POST',
        '/performance/{id}/appeal-review',
        (r) => r.appealStatus === 'PENDING',
      ),
    ],
  },
  {
    title: '培训管理',
    group: groupTalent,
    description: '维护计划、报名并登记结业。',
    path: '/trainings',
    route: 'trainings',
    columns: ['code', 'title', 'startDate', 'endDate', 'status', 'enrolled'],
    primary: [action('创建培训', 'POST', '/trainings')],
    row: [
      action('编辑培训', 'PATCH', '/trainings/{id}'),
      action(
        '报名',
        'POST',
        '/trainings/{id}/enrollments',
        (r) => r.status === 'OPEN' && !r.enrolled,
      ),
      action('参训记录', 'GET', '/trainings/{id}/enrollments'),
    ],
  },
  {
    title: '人力成本',
    group: groupReports,
    description: '按工资单部门快照汇总，低样本金额及分布按接口隐藏。',
    path: '/reports/payroll',
    route: 'payroll-report',
    columns: [
      'departmentName',
      'month',
      'employeeCount',
      'totalNet',
      'averageNet',
      'distribution',
    ],
  },
  {
    title: '出勤统计',
    group: groupReports,
    description: '查询部门月度出勤率及各类考勤人数。',
    path: '/reports/attendance',
    route: 'attendance-report',
    columns: [
      'departmentName',
      'month',
      'presentDays',
      'lateDays',
      'absentDays',
      'leaveDays',
      'attendanceRate',
    ],
  },
  {
    title: '绩效分布',
    group: groupReports,
    description: '按季度查看各部门的绩效等级分布。',
    path: '/reports/performance',
    route: 'performance-report',
    columns: [
      'departmentName',
      'quarter',
      'gradeA',
      'gradeB',
      'gradeC',
      'gradeD',
    ],
  },
  {
    title: '离职统计',
    group: groupReports,
    description: '按月查看离职人数与月初在岗口径。',
    path: '/reports/turnover',
    route: 'turnover-report',
    columns: [
      'departmentName',
      'month',
      'openingHeadcount',
      'departures',
      'turnoverRate',
    ],
  },
  {
    title: '账号与角色',
    group: groupAdmin,
    description: '管理登录账号、员工绑定及角色。',
    path: '/accounts',
    route: 'accounts',
    columns: ['username', 'role', 'employeeId', 'enabled'],
    primary: [action('创建账号', 'POST', '/accounts')],
    row: [
      action('编辑账号', 'PATCH', '/accounts/{id}'),
      action('重置密码', 'POST', '/accounts/{id}/reset-password'),
    ],
  },
  {
    title: '审计日志',
    group: groupAdmin,
    description: '按资源或请求号查看授权范围内的操作记录。',
    path: '/audit-logs',
    route: 'audit',
    columns: [
      'createdAt',
      'actorId',
      'action',
      'resourceType',
      'resourceId',
      'result',
      'requestId',
    ],
  },
  {
    title: '备份任务',
    group: groupAdmin,
    description: '创建备份任务并核对执行状态与校验值。',
    path: '/backups',
    route: 'backups',
    columns: [
      'id',
      'status',
      'fileName',
      'sizeBytes',
      'createdAt',
      'finishedAt',
    ],
    primary: [action('创建备份', 'POST', '/backups')],
    row: [action('查看状态', 'GET', '/backups/{id}')],
  },
  {
    title: '自然语言查询',
    group: groupAI,
    description: '在授权范围内查询符合固定模板的员工指标。',
    route: 'ai-query',
    primary: [action('发起查询', 'POST', '/ai/query')],
  },
  {
    title: '风险建议',
    group: groupAI,
    description: '按月份生成和审核建议，决定权保留给审核人。',
    path: '/ai/suggestions',
    route: 'ai-suggestions',
    columns: [
      'employeeRef',
      'month',
      'riskScore',
      'signals',
      'recommendation',
      'status',
      'reviewNote',
    ],
    primary: [action('生成风险建议', 'POST', '/ai/risks')],
    row: [
      action(
        '审核建议',
        'POST',
        '/ai/suggestions/{id}/review',
        status('PENDING'),
      ),
    ],
  },
  {
    title: '开发 SQL 建议',
    group: groupAI,
    description: '输入脱敏结构或执行计划，查看和复制候选 SQL。',
    route: 'ai-advice',
    primary: [action('请求建议', 'POST', '/ai/sql-advice')],
  },
]
export const enrollmentActions = [
  action('登记结业', 'POST', '/enrollments/{id}/complete', status('ENROLLED')),
]
export const settings: Resource = {
  title: '账号安全',
  group: '个人设置',
  description: '修改登录密码后，需要重新登录。',
  route: 'settings',
  primary: [action('修改密码', 'POST', '/auth/change-password')],
}

export const allowed = (user: User, page: Resource) =>
  page.path
    ? permits(user, 'GET', page.path)
    : Boolean(page.primary?.some((a) => permits(user, a.method, a.path)))

export function recentlyVisited(userId: number): string[] {
  try {
    const stored: unknown = JSON.parse(
      sessionStorage.getItem('hr-recent-' + userId) || '[]',
    )
    return Array.isArray(stored)
      ? stored.filter((value) => typeof value === 'string').slice(0, 4)
      : []
  } catch {
    return []
  }
}

export function recordVisit(userId: number, route: string) {
  const previous = recentlyVisited(userId)
  try {
    sessionStorage.setItem(
      'hr-recent-' + userId,
      JSON.stringify(
        [route, ...previous.filter((item) => item !== route)].slice(0, 4),
      ),
    )
  } catch {
    // The workbench remains usable when browser storage is blocked.
  }
}
