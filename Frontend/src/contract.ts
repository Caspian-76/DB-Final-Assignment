import raw from './generated/contract.json'
import type { components, paths } from './generated/api'

export type Role = components['schemas']['Role']
export type User = components['schemas']['SessionUser']
export type Options = components['schemas']['DirectoryOptions']
export type Row = Record<string, unknown>
export type Page = { items: Row[]; page: number; size: number; total: number }
export type Path = keyof paths
export type Schema = {
  $ref?: string
  type?: string | string[]
  format?: string
  enum?: string[]
  anyOf?: Schema[]
  oneOf?: Schema[]
  allOf?: Schema[]
  required?: string[]
  properties?: Record<string, Schema>
  pattern?: string
  minLength?: number
  maxLength?: number
  minimum?: number
  maximum?: number
}
export type Parameter = { name: string; schema: Schema; required?: boolean }
export type Operation = {
  roles: Role[] | null
  body: Schema | null
  query: Parameter[]
}
const operations = raw.operations as unknown as Record<string, Operation>
const schemas = raw.schemas as unknown as Record<string, Schema>

export function operation(method: string, path: string): Operation {
  const entry = operations[method + ' ' + path]
  if (!entry) throw new Error('未定义的接口：' + method + ' ' + path)
  return entry
}

export function permits(user: User, method: string, path: string) {
  const { roles } = operation(method, path)
  return (
    (!roles || roles.includes(user.role)) &&
    (!path.startsWith('/ai/') || user.aiEnabled)
  )
}

export function schemaOf(field: Schema): Schema {
  if (field.$ref) return schemaOf(schemas[field.$ref.split('/').at(-1)!])
  const branches =
    field.anyOf ??
    field.oneOf ??
    (field.type || field.properties ? undefined : field.allOf)
  return branches?.length
    ? schemaOf(branches.find((v) => v.type !== 'null') ?? branches[0])
    : field
}
export function nullable(field: Schema) {
  return (
    (Array.isArray(field.type) && field.type.includes('null')) ||
    Boolean((field.anyOf ?? field.oneOf)?.some((v) => v.type === 'null'))
  )
}

export const roleNames: Record<Role, string> = {
  ADMIN: '系统管理员',
  HR_STAFF: '人事专员',
  HR_LEAD: '人事主管',
  MANAGER: '部门经理',
  EMPLOYEE: '员工',
}
const labels: Record<string, string> = {
  id: '编号',
  name: '名称',
  code: '编码',
  parentId: '上级部门',
  managerId: '部门经理',
  status: '状态',
  enabled: '启用状态',
  role: '角色',
  username: '用户名',
  password: '密码',
  currentPassword: '当前密码',
  newPassword: '新密码',
  employeeId: '员工',
  employeeNo: '工号',
  employeeRef: '员工引用',
  maskedIdNumber: '证件号（脱敏）',
  idNumber: '证件号',
  departmentId: '部门',
  departmentName: '部门',
  positionId: '职位',
  grade: '等级',
  hireDate: '入职日期',
  leftDate: '离职日期',
  minSalary: '最低工资',
  maxSalary: '最高工资',
  basicSalary: '基本工资',
  positionSalary: '岗位工资',
  netSalary: '实发工资',
  otherDeduction: '其他扣款',
  bonus: '奖金',
  deduction: '扣款',
  socialInsurance: '社保公积金',
  adjustsSalaryId: '调整原单编号',
  adjustmentReason: '调整原因',
  month: '月份',
  quarter: '季度',
  keyword: '搜索关键词',
  contractNo: '合同编号',
  previousContractId: '原合同编号',
  startDate: '开始日期',
  endDate: '结束日期',
  expiringSoon: '60 天内到期',
  expiresSoon: '即将到期',
  effectiveDate: '生效日期',
  type: '异动类型',
  reviewNote: '审核备注',
  targetDepartmentId: '目标部门',
  targetPositionId: '目标职位',
  newBasicSalary: '新基本工资',
  newPositionSalary: '新岗位工资',
  reason: '事由',
  note: '备注',
  decision: '审批结论',
  handoverConfirmed: '已完成交接',
  workDate: '工作日期',
  checkInAt: '签到时间',
  checkOutAt: '签退时间',
  baseStatus: '基础考勤状态',
  leaveRequestId: '请假编号',
  hrId: '终审人',
  returnDate: '返岗日期',
  score: '分数',
  comment: '评语',
  appealStatus: '申诉状态',
  appealReason: '申诉理由',
  appealResult: '申诉结果',
  result: '结果',
  title: '标题',
  trainingId: '培训编号',
  enrolled: '已报名',
  certificateNo: '证书编号',
  employeeCount: '人数',
  totalNet: '实发合计',
  averageNet: '人均实发',
  distribution: '薪酬分布',
  presentDays: '正常天数',
  lateDays: '迟到天数',
  absentDays: '缺勤天数',
  leaveDays: '请假天数',
  attendanceRate: '出勤率',
  gradeA: 'A 档',
  gradeB: 'B 档',
  gradeC: 'C 档',
  gradeD: 'D 档',
  openingHeadcount: '月初在岗',
  departures: '当月离职',
  turnoverRate: '离职率',
  actorId: '操作者',
  action: '操作',
  resourceType: '资源类型',
  resourceId: '资源编号',
  createdAt: '创建时间',
  requestId: '请求号',
  finishedAt: '完成时间',
  fileName: '备份文件',
  sizeBytes: '大小（字节）',
  checksum: '校验值',
  question: '问题',
  mode: '建议模式',
  input: '表结构或执行计划摘要',
  explanation: '说明',
  suggestedSql: '候选 SQL',
  sqlTemplate: '查询模板',
  riskScore: '风险分',
  signals: '风险信号',
  recommendation: '建议',
  reviewedBy: '审核人',
  rows: '查询结果',
  usage: '模型统计',
  label: '区间',
}

export const label = (key: string) => labels[key] || key
const statuses: Record<string, string> = {
  ACTIVE: '启用／在岗',
  INACTIVE: '停用',
  PROBATION: '试用',
  LEFT: '离职',
  SIGNED: '已签约',
  VOID: '已作废',
  PENDING: '待审批',
  APPROVED: '已批准',
  REJECTED: '已拒绝',
  PENDING_MANAGER: '待经理初审',
  PENDING_HR: '待 HR 终审',
  CANCELLED: '已撤回',
  CLOSED: '已关闭',
  LOCKED: '已锁定',
  PRESENT: '正常',
  LATE: '迟到',
  ABSENT: '缺勤',
  LEAVE: '请假',
  ONBOARD: '入职',
  CONFIRM: '转正',
  MOVE: '调动',
  PROMOTE: '晋升',
  RAISE: '调薪',
  RESIGN: '离职',
  OPEN: '开放报名',
  ENROLLED: '已报名',
  COMPLETED: '已结业',
  APPROVE: '批准',
  REJECT: '拒绝',
  NONE: '无申诉',
  QUEUED: '排队中',
  RUNNING: '执行中',
  SUCCEEDED: '成功',
  SUCCESS: '成功',
  FAILED: '失败',
}
export const enumLabel = (key: string) =>
  roleNames[key as Role] || statuses[key] || key
export function display(key: string, value: unknown): string {
  if (value === null)
    return ['totalNet', 'averageNet', 'distribution'].includes(key)
      ? '样本不足'
      : '—'
  if (value === undefined || value === '') return '—'
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (
    typeof value === 'number' &&
    (key === 'attendanceRate' || key === 'turnoverRate')
  )
    return (value * 100).toFixed(1) + '%'
  if (Array.isArray(value) && key === 'distribution')
    return value.map((v) => `${v.label}：${v.employeeCount} 人`).join('；')
  if (typeof value === 'object') return JSON.stringify(value, null, 2)
  if (
    typeof value === 'string' &&
    ['status', 'type', 'appealStatus', 'role', 'decision'].includes(key)
  )
    return enumLabel(value)
  return String(value)
}
