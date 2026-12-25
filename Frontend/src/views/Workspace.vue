<script setup lang="ts">
import {
  computed,
  onMounted,
  onUnmounted,
  reactive,
  ref,
  shallowRef,
} from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ApiError, clearSession, request, session } from '../api'
import {
  display,
  label,
  nullable,
  operation,
  permits,
  schemaOf,
  type Options,
  type Page,
  type Row,
  type Schema,
} from '../contract'
import { enrollmentActions, type Action, type Resource } from '../resources'
import FieldInput from './FieldInput.vue'

const { page } = defineProps<{ page: Resource }>()
const router = useRouter()
const route = useRoute()
const can = (a: Action) =>
  !!session.user && permits(session.user, a.method, a.path)
const accessible = computed(
  () =>
    !!session.user &&
    (page.path
      ? permits(session.user, 'GET', page.path)
      : page.primary?.some(can)),
)
const primary = computed(() => page.primary?.filter(can) || [])
const filters = computed(() =>
  page.path
    ? operation('GET', page.path).query.filter(
        (v) =>
          !['page', 'size'].includes(v.name) &&
          !(
            session.user?.role === 'EMPLOYEE' &&
            ['employeeId', 'departmentId'].includes(v.name)
          ),
      )
    : [],
)
const dateParts = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: 'numeric',
}).formatToParts()
const dateYear = Number(dateParts.find((p) => p.type === 'year')?.value)
const dateMonth = Number(dateParts.find((p) => p.type === 'month')?.value)
const prior = new Date(Date.UTC(dateYear, dateMonth - 2, 1))
const month =
  import.meta.env.MODE === 'mock' ? '2026-06' : prior.toISOString().slice(0, 7)
const quarter =
  import.meta.env.MODE === 'mock'
    ? '2026-Q2'
    : `${prior.getUTCFullYear()}-Q${Math.floor(prior.getUTCMonth() / 3) + 1}`
const defaults = Object.fromEntries(
  filters.value.map((f) => [
    f.name,
    f.name === 'month' ? month : f.name === 'quarter' ? quarter : '',
  ]),
)
const initial = { ...defaults }
for (const key of Object.keys(initial)) {
  const value = route.query[key]
  if (typeof value === 'string') initial[key] = value
}
const filter = reactive<Row>({ ...initial })
let applied: Row = { ...initial }
const dataset = ref<Page>({ items: [], page: 1, size: 20, total: 0 })
const options = ref<Options>({ employees: [], departments: [], positions: [] })
const loading = ref(false),
  busy = ref(false),
  optionsLoading = ref(false)
const listError = ref(''),
  formError = ref(''),
  optionsError = ref(''),
  message = ref(''),
  requestId = ref('')
const fieldErrors = ref<Record<string, string>>({})
const detail = ref<Row | null>(null)
const detailAction = shallowRef<Action | null>(null)
const detailRow = shallowRef<Row>({})
const related = ref<{ title: string; data: Page; path: string }[]>([])
const detailError = ref('')
const recent = ref<Row | null>(null)
const selected = ref<Action | null>(null)
const selectedRow = ref<Row>({})
const draft = reactive<Row>({})
const editor = ref<HTMLDialogElement>()
let listVersion = 0
const live = ref(true)
const textCopy = ref('')
onUnmounted(() => {
  live.value = false
  listVersion++
})

const rawFields = computed(() => {
  if (!selected.value) return []
  const spec = operation(selected.value.method, selected.value.path).body
  if (!spec) return []
  const schema = schemaOf(spec)
  return Object.entries(schema.properties ?? {})
    .filter(([key]) => {
      if (
        selected.value?.path === '/transfers' &&
        session.user?.role === 'EMPLOYEE'
      )
        return key === 'reason'
      if (selected.value?.path === '/transfers') {
        if (key === 'targetDepartmentId') return draft.type === 'MOVE'
        if (key === 'targetPositionId')
          return draft.type === 'MOVE' || draft.type === 'PROMOTE'
        if (['newBasicSalary', 'newPositionSalary'].includes(key))
          return draft.type === 'RAISE'
      }
      if (key === 'handoverConfirmed')
        return (
          selectedRow.value.type === 'RESIGN' && draft.decision === 'APPROVE'
        )
      return true
    })
    .map(([key, rule]) => {
      const field = schemaOf(rule)
      const typeOptions =
        session.user?.role === 'MANAGER' &&
        selected.value?.path === '/transfers' &&
        key === 'type'
          ? {
              ...field,
              enum: field.enum?.filter((v) =>
                ['CONFIRM', 'MOVE', 'PROMOTE'].includes(v),
              ),
            }
          : rule
      return {
        key,
        rule: typeOptions,
        required:
          (schema.required?.includes(key) && !nullable(rule)) ||
          (selected.value?.path === '/transfers' &&
            session.user?.role !== 'EMPLOYEE' &&
            key === 'employeeId') ||
          (selected.value?.path === '/transfers' &&
            ((key === 'targetDepartmentId' && draft.type === 'MOVE') ||
              (key === 'targetPositionId' && draft.type === 'PROMOTE') ||
              (key === 'newBasicSalary' && draft.type === 'RAISE'))),
      }
    })
})

const columns = computed(() => page.columns ?? [])
const departmentTree = computed(() => {
  const rows = dataset.value.items
  if (page.route !== 'departments')
    return rows.map((row) => ({ row, depth: 0 }))
  const ordered: { row: Row; depth: number }[] = []
  const seen = new Set<unknown>()
  const ids = new Set(rows.map((r) => r.id))
  function visit(row: Row, depth: number) {
    if (seen.has(row.id)) return
    seen.add(row.id)
    ordered.push({ row, depth })
    rows
      .filter((r) => r.parentId === row.id)
      .forEach((r) => visit(r, depth + 1))
  }
  rows.filter((r) => !ids.has(r.parentId)).forEach((r) => visit(r, 0))
  rows.forEach((r) => visit(r, 0))
  return ordered
})

function toPath(path: string, row: Row) {
  return path.replace('{id}', encodeURIComponent(String(row.id)))
}
function displayValue(key: string, value: unknown) {
  if (value === null || value === undefined) return display(key, value)
  const list = ['departmentId', 'parentId', 'targetDepartmentId'].includes(key)
    ? options.value.departments
    : ['positionId', 'targetPositionId'].includes(key)
      ? options.value.positions
      : key === 'employeeId' || key === 'managerId'
        ? options.value.employees
        : []
  const found = list.find((o) => o.id === value)
  return found ? found.name : display(key, value)
}
function query(values: Row) {
  const params = new URLSearchParams()
  for (const [k, v] of Object.entries(values))
    if (v !== '' && v !== null && v !== undefined) params.set(k, String(v))
  return params.size ? '?' + params : ''
}
async function load(pageNo = dataset.value.page) {
  if (!page.path || !accessible.value) return
  const version = ++listVersion
  listError.value = ''
  loading.value = true
  try {
    const list = page.path
    const entry = operation('GET', list)
    let result = await request<Page>(
      'GET',
      list + query({ ...applied, page: pageNo, size: 20 }),
    )
    if (version !== listVersion) return
    const last = Math.max(1, Math.ceil(result.data.total / result.data.size))
    if (pageNo > last && entry.query.some((v) => v.name === 'page')) {
      result = await request<Page>(
        'GET',
        list + query({ ...applied, page: last, size: 20 }),
      )
    }
    if (version === listVersion) {
      dataset.value = result.data
      if (!requestId.value) requestId.value = result.requestId
    }
  } catch (error) {
    if (version === listVersion) listError.value = describe(error)
  } finally {
    if (version === listVersion) loading.value = false
  }
}
async function directory() {
  if (!session.user || !permits(session.user, 'GET', '/directory/options'))
    return
  optionsLoading.value = true
  optionsError.value = ''
  try {
    options.value = (await request<Options>('GET', '/directory/options')).data
  } catch (error) {
    optionsError.value = describe(error)
  } finally {
    optionsLoading.value = false
  }
}
function describe(error: unknown) {
  const e = error as ApiError
  return e.message + (e.requestId ? '（请求号 ' + e.requestId + '）' : '')
}
function apply() {
  applied = { ...filter }
  void load(1)
}
function reset() {
  Object.assign(filter, defaults)
  apply()
}
onMounted(() => {
  if (accessible.value) void Promise.all([load(), directory()])
})
function show(action: Action, row: Row = {}) {
  if (action.method === 'GET') {
    void getDetail(action, row)
    return
  }
  selected.value = action
  selectedRow.value = row
  fieldErrors.value = {}
  formError.value = ''
  message.value = ''
  for (const key in draft) delete draft[key]
  const body = operation(action.method, action.path).body
  if (body)
    for (const key of Object.keys(schemaOf(body).properties ?? {})) {
      if (action.method === 'PATCH' || action.method === 'PUT') {
        const value =
          key === 'baseStatus' && row.status !== 'LEAVE' ? row.status : row[key]
        if (value !== undefined && value !== null) draft[key] = value
      }
      if (key === 'month' && draft.month === undefined) draft.month = month
      if (key === 'quarter' && draft.quarter === undefined)
        draft.quarter = quarter
      if (
        ['bonus', 'otherDeduction', 'socialInsurance'].includes(key) &&
        draft[key] === undefined
      )
        draft[key] = '0.00'
      if (key === 'employeeId' && row.employeeId !== undefined)
        draft[key] = row.employeeId
      if (key === 'type' && session.user?.role === 'EMPLOYEE')
        draft[key] = 'RESIGN'
    }
  editor.value?.showModal()
}
function escapeEditor(event: Event) {
  if (busy.value) event.preventDefault()
}
function closeEditor() {
  if (!busy.value) editor.value?.close()
}
async function getDetail(action: Action, row: Row) {
  detail.value = null
  detailError.value = ''
  related.value = []
  detailAction.value = action
  detailRow.value = row
  try {
    const result = await request<Row>('GET', toPath(action.path, row))
    if (!live.value || detailAction.value !== action || detailRow.value !== row)
      return
    detail.value = result.data
    if (action.path === '/employees/{id}' && session.user) {
      const work = [
        ['劳动合同', '/contracts'],
        ['人事异动', '/transfers'],
      ].filter(([, path]) => permits(session.user!, 'GET', path))
      const lists = await Promise.all(
        work.map(async ([title, path]) => ({
          title,
          path,
          data: (
            await request<Page>(
              'GET',
              path + query({ employeeId: row.id, page: 1, size: 20 }),
            )
          ).data,
        })),
      )
      if (
        live.value &&
        detailAction.value === action &&
        detailRow.value === row
      )
        related.value = lists
    }
  } catch (error) {
    if (detailAction.value === action && detailRow.value === row)
      detailError.value = describe(error)
  }
}
async function relatedPage(
  target: { title: string; data: Page; path: string },
  next: number,
) {
  try {
    target.data = (
      await request<Page>(
        'GET',
        target.path +
          query({ employeeId: detailRow.value.id, page: next, size: 20 }),
      )
    ).data
  } catch (error) {
    detailError.value = describe(error)
  }
}
async function enrollmentPage(next: number) {
  if (!detailAction.value) return
  try {
    detail.value = (
      await request<Row>(
        'GET',
        toPath(detailAction.value.path, detailRow.value) +
          query({ page: next, size: 20 }),
      )
    ).data
  } catch (error) {
    detailError.value = describe(error)
  }
}
function convert(schema: Schema, value: unknown) {
  const rule = schemaOf(schema)
  if (rule.type === 'integer' || rule.type === 'number') return Number(value)
  if (rule.type === 'boolean') return value === 'true' || value === true
  if (
    rule.format === 'date-time' &&
    typeof value === 'string' &&
    !value.endsWith('Z')
  ) {
    return new Date(
      value + (value.length === 16 ? ':00' : '') + '+08:00',
    ).toISOString()
  }
  return value
}
async function submit() {
  const action = selected.value
  if (!action || busy.value) return
  formError.value = ''
  fieldErrors.value = {}
  const body = operation(action.method, action.path).body
  const values: Row = {}
  if (body) {
    for (const { key, rule } of rawFields.value) {
      const input = draft[key]
      if (input === undefined || input === '') {
        if (
          nullable(rule) &&
          (input === '' || schemaOf(body).required?.includes(key))
        )
          values[key] = null
      } else values[key] = convert(rule, input)
    }
    if (action.path === '/transfers' && session.user?.role === 'EMPLOYEE')
      values.type = 'RESIGN'
    if (
      typeof values.startDate === 'string' &&
      typeof values.endDate === 'string' &&
      values.startDate > values.endDate
    ) {
      fieldErrors.value = { endDate: '结束日期不得早于开始日期。' }
      return
    }
    if (
      values.minSalary !== undefined &&
      values.maxSalary !== undefined &&
      Number(values.maxSalary) < Number(values.minSalary)
    ) {
      fieldErrors.value = { maxSalary: '最高工资不得低于最低工资。' }
      return
    }
    if (
      action.path === '/transfers/{id}/review' &&
      selectedRow.value.type === 'RESIGN' &&
      values.decision === 'APPROVE' &&
      values.handoverConfirmed !== true
    ) {
      fieldErrors.value = { handoverConfirmed: '批准离职前须确认交接。' }
      return
    }
    if (
      action.path === '/transfers' &&
      values.type === 'MOVE' &&
      !values.targetDepartmentId
    ) {
      fieldErrors.value = { targetDepartmentId: '请选择目标部门。' }
      return
    }
  }
  busy.value = true
  try {
    const result = await request<Row>(
      action.method,
      toPath(action.path, selectedRow.value),
      body ? values : undefined,
    )
    if (!live.value) return
    requestId.value = result.requestId
    message.value = action.label + '成功'
    recent.value =
      !page.path || action.path === '/backups' ? (result.data ?? null) : null
    editor.value?.close()
    if (action.path === '/auth/change-password') {
      clearSession()
      await router.replace('/login')
      return
    }
    await load()
    if (
      ['/accounts', '/departments', '/positions', '/employees'].some((p) =>
        action.path.startsWith(p),
      )
    )
      await directory()
    if (action.path === '/enrollments/{id}/complete' && detailAction.value) {
      await enrollmentPage(Number(detail.value?.page ?? 1))
    } else if (
      detailAction.value &&
      selectedRow.value.id === detailRow.value.id
    )
      await getDetail(detailAction.value, detailRow.value)
  } catch (error) {
    const e = error as ApiError
    formError.value = describe(e)
    fieldErrors.value = e.fields ?? {}
    if (e.status === 409) {
      await load()
      if (detailAction.value)
        await getDetail(detailAction.value, detailRow.value)
    }
  } finally {
    busy.value = false
  }
}
async function copySql(value: unknown) {
  textCopy.value = ''
  try {
    await navigator.clipboard.writeText(String(value))
    textCopy.value = '已复制'
  } catch {
    textCopy.value = '无法访问剪贴板，请选中文字复制。'
  }
}
const closeDetail = () => {
  detailAction.value = null
  detail.value = null
  detailError.value = ''
}
const detailItems = computed(() =>
  Array.isArray(detail.value?.items) ? (detail.value.items as Row[]) : [],
)
</script>
<template>
  <section v-if="!accessible" class="notice-page surface">
    <h1>无权访问</h1>
    <p>该页面对当前角色或功能配置不可用。</p>
    <RouterLink class="secondary" to="/">返回工作台</RouterLink>
  </section>
  <template v-else>
    <section class="page-head">
      <div>
        <h1>{{ page.title }}</h1>
        <p>{{ page.description }}</p>
      </div>
      <div class="actions">
        <button
          v-for="a in primary"
          :key="a.label"
          class="primary"
          @click="show(a)"
        >
          {{ a.label }}
        </button>
        <button
          v-if="page.path"
          class="secondary"
          :disabled="loading"
          @click="load()"
        >
          刷新
        </button>
      </div>
    </section>
    <p v-if="optionsError" class="feedback error" role="alert">
      {{ optionsError }}
      <button
        class="secondary small"
        :disabled="optionsLoading"
        @click="directory()"
      >
        重试加载选项
      </button>
    </p>
    <div v-if="message" class="feedback success" role="status">
      {{ message }} <span v-if="requestId">请求号 {{ requestId }}</span>
    </div>
    <section v-if="page.path" class="surface workspace">
      <form v-if="filters.length" class="filters" @submit.prevent="apply">
        <FieldInput
          v-for="f in filters"
          :key="f.name"
          v-model="filter[f.name]"
          :field="f.name"
          :schema="f.schema"
          :required="f.required"
          :options="options"
          id-prefix="filter"
          filter
        />
        <div class="actions">
          <button class="primary" :disabled="loading">查询</button
          ><button type="button" class="secondary" @click="reset">重置</button>
        </div>
      </form>
      <p v-if="listError" class="feedback error" role="alert">
        {{ listError }}
        <button class="secondary small" @click="load()">重试</button>
      </p>
      <p v-else-if="loading" class="empty" role="status">正在读取数据…</p>
      <p v-else-if="!dataset.items.length" class="empty">
        暂无符合条件的记录。
      </p>
      <div
        v-else
        class="table-scroll"
        tabindex="0"
        aria-label="列表，可横向滚动"
      >
        <table>
          <thead>
            <tr>
              <th v-for="key in columns" :key="key">{{ label(key) }}</th>
              <th v-if="page.row?.some(can)">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="({ row, depth }, index) in departmentTree"
              :key="String(row.id ?? index)"
            >
              <td v-for="k in columns" :key="k">
                <span
                  :style="
                    k === 'name' && depth
                      ? { paddingInlineStart: Math.min(depth, 8) * 15 + 'px' }
                      : undefined
                  "
                  :class="{ pill: ['status', 'appealStatus'].includes(k) }"
                  :data-state="
                    ['status', 'appealStatus'].includes(k) ? row[k] : undefined
                  "
                  >{{ displayValue(k, row[k]) }}</span
                >
              </td>
              <td v-if="page.row?.some(can)" class="row-actions">
                <button
                  v-for="a in page.row.filter(
                    (a) => can(a) && (!a.when || a.when(row, session.user!)),
                  )"
                  :key="a.label"
                  class="link-button"
                  @click="show(a, row)"
                >
                  {{ a.label }}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <footer class="pagination">
        <span>共 {{ dataset.total }} 条 ｜ 第 {{ dataset.page }} 页</span>
        <div class="actions">
          <button
            class="secondary small"
            :disabled="loading || dataset.page <= 1"
            @click="load(dataset.page - 1)"
          >
            上一页
          </button>
          <button
            class="secondary small"
            :disabled="loading || dataset.page * dataset.size >= dataset.total"
            @click="load(dataset.page + 1)"
          >
            下一页
          </button>
        </div>
      </footer>
    </section>
    <section v-if="detailAction" class="surface details">
      <div class="section-head">
        <h2>{{ detailAction.label }}</h2>
        <div class="actions">
          <button
            class="secondary small"
            @click="getDetail(detailAction, detailRow)"
          >
            刷新详情</button
          ><button class="secondary small" @click="closeDetail">关闭</button>
        </div>
      </div>
      <p v-if="detailError" class="feedback error" role="alert">
        {{ detailError }}
      </p>
      <p v-else-if="!detail" role="status">正在读取详情…</p>
      <template v-if="detail">
        <template v-if="detailAction.path.includes('/enrollments')">
          <p v-if="!detailItems.length">暂无参训记录。</p>
          <div v-else class="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>员工</th>
                  <th>状态</th>
                  <th>成绩</th>
                  <th>证书</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in detailItems" :key="String(row.id)">
                  <td>{{ displayValue('employeeId', row.employeeId) }}</td>
                  <td>{{ display('status', row.status) }}</td>
                  <td>{{ display('score', row.score) }}</td>
                  <td>{{ display('certificateNo', row.certificateNo) }}</td>
                  <td>
                    <button
                      v-for="a in enrollmentActions.filter(
                        (v) =>
                          can(v) && (!v.when || v.when(row, session.user!)),
                      )"
                      :key="a.label"
                      class="link-button"
                      @click="show(a, row)"
                    >
                      {{ a.label }}
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="pagination">
            <span>共 {{ detail.total }} 条 ｜ 第 {{ detail.page }} 页</span>
            <div class="actions">
              <button
                class="secondary small"
                :disabled="Number(detail.page) <= 1"
                @click="enrollmentPage(Number(detail.page) - 1)"
              >
                上一页
              </button>
              <button
                class="secondary small"
                :disabled="
                  Number(detail.page) * Number(detail.size) >=
                  Number(detail.total)
                "
                @click="enrollmentPage(Number(detail.page) + 1)"
              >
                下一页
              </button>
            </div>
          </div>
        </template>
        <dl v-else class="detail-grid">
          <div v-for="[k, v] in Object.entries(detail)" :key="k">
            <dt>{{ label(k) }}</dt>
            <dd>{{ displayValue(k, v) }}</dd>
          </div>
        </dl>
        <section v-for="r in related" :key="r.path" class="related">
          <h3>{{ r.title }}</h3>
          <p v-if="!r.data.items.length">暂无记录。</p>
          <ul v-else>
            <li v-for="entry in r.data.items" :key="String(entry.id)">
              {{ entry.contractNo ?? display('type', entry.type) }} ·
              {{ display('status', entry.status) }}
            </li>
          </ul>
          <div class="actions">
            <button
              class="secondary small"
              :disabled="r.data.page <= 1"
              @click="relatedPage(r, r.data.page - 1)"
            >
              上一页
            </button>
            <button
              class="secondary small"
              :disabled="r.data.page * r.data.size >= r.data.total"
              @click="relatedPage(r, r.data.page + 1)"
            >
              下一页
            </button>
          </div>
        </section>
      </template>
    </section>
    <section v-if="recent" class="surface details results">
      <h2>处理结果</h2>
      <div v-for="[k, v] in Object.entries(recent)" :key="k" class="result-row">
        <strong>{{ label(k) }}</strong>
        <button
          v-if="k === 'suggestedSql' && v"
          class="secondary small"
          @click="copySql(v)"
        >
          复制
        </button>
        <span role="status" v-if="k === 'suggestedSql'">{{ textCopy }}</span>
        <pre>{{ display(k, v) }}</pre>
      </div>
    </section>
    <dialog ref="editor" @cancel="escapeEditor" class="editor">
      <form @submit.prevent="submit">
        <header class="section-head">
          <h2>{{ selected?.label }}</h2>
          <button
            type="button"
            class="secondary small"
            :disabled="busy"
            @click="closeEditor"
          >
            关闭
          </button>
        </header>
        <p v-if="!rawFields.length">确认执行此操作？</p>
        <div class="form-grid">
          <FieldInput
            v-for="f in rawFields"
            :key="f.key"
            v-model="draft[f.key]"
            :field="f.key"
            :schema="f.rule"
            :required="f.required"
            :options="options"
            :error="fieldErrors[f.key]"
          />
        </div>
        <p v-if="formError" class="feedback error" role="alert">
          {{ formError }}
          <span
            v-if="
              Object.keys(fieldErrors).some(
                (k) => !rawFields.some((f) => f.key === k),
              )
            "
            >{{
              Object.entries(fieldErrors)
                .filter(([k]) => !rawFields.some((f) => f.key === k))
                .map(([k, v]) => label(k) + ' ' + v)
                .join('；')
            }}</span
          >
        </p>
        <footer class="actions editor-actions">
          <button
            type="button"
            class="secondary"
            :disabled="busy"
            @click="closeEditor"
          >
            取消</button
          ><button class="primary" :disabled="busy || optionsLoading">
            {{ busy ? '提交中…' : '确认提交' }}
          </button>
        </footer>
      </form>
    </dialog>
  </template>
</template>
