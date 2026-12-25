<script setup lang="ts">
import { computed, onMounted, reactive } from 'vue'
import { request, session } from '../api'
import { allowed, recentlyVisited, resources } from '../resources'
import { roleNames, type Page, type Role } from '../contract'

const priorities: Record<Role, string[]> = {
  ADMIN: ['accounts', 'audit', 'backups'],
  HR_STAFF: ['employees', 'leave-requests', 'calculate', 'contracts'],
  HR_LEAD: ['transfers', 'salaries', 'performance', 'payroll-report'],
  MANAGER: ['leave-requests', 'attendance', 'performance', 'employees'],
  EMPLOYEE: ['leave-requests', 'salaries', 'performance', 'trainings'],
}

type Summary = { label: string; route: string; query?: Record<string, string> }

const queues: Record<Role, Summary[]> = {
  ADMIN: [
    { label: '启用中的账号', route: 'accounts', query: { enabled: 'true' } },
    { label: '备份任务记录', route: 'backups' },
  ],
  HR_STAFF: [
    {
      label: '待终审请假',
      route: 'leave-requests',
      query: { status: 'PENDING_HR' },
    },
    {
      label: '60 天内到期合同',
      route: 'contracts',
      query: { expiringSoon: 'true' },
    },
    { label: '开放报名培训', route: 'trainings', query: { status: 'OPEN' } },
  ],
  HR_LEAD: [
    {
      label: '待审批人事异动',
      route: 'transfers',
      query: { status: 'PENDING' },
    },
    {
      label: '60 天内到期合同',
      route: 'contracts',
      query: { expiringSoon: 'true' },
    },
  ],
  MANAGER: [
    {
      label: '待初审请假',
      route: 'leave-requests',
      query: { status: 'PENDING_MANAGER' },
    },
    {
      label: '待审批人事异动',
      route: 'transfers',
      query: { status: 'PENDING' },
    },
  ],
  EMPLOYEE: [
    {
      label: '待经理初审的请假',
      route: 'leave-requests',
      query: { status: 'PENDING_MANAGER' },
    },
    {
      label: '待 HR 终审的请假',
      route: 'leave-requests',
      query: { status: 'PENDING_HR' },
    },
    { label: '开放报名培训', route: 'trainings', query: { status: 'OPEN' } },
  ],
}

const visible = computed(() =>
  session.user ? resources.filter((page) => allowed(session.user!, page)) : [],
)
const recommended = computed(() =>
  (session.user ? priorities[session.user.role] : [])
    .map((route) => visible.value.find((page) => page.route === route))
    .filter((page) => page !== undefined),
)
const recent = computed(() =>
  (session.user ? recentlyVisited(session.user.id) : [])
    .map((route) => visible.value.find((page) => page.route === route))
    .filter((page) => page !== undefined),
)
const summaries = computed(() =>
  (session.user ? queues[session.user.role] : []).flatMap((item) => {
    const path = visible.value.find((page) => page.route === item.route)?.path
    return path ? [{ ...item, path }] : []
  }),
)
const totals = reactive<Record<string, number | null>>({})
const failure = reactive<Record<string, boolean>>({})

async function loadSummary(item: (typeof summaries.value)[number]) {
  const params = new URLSearchParams({ ...item.query, page: '1', size: '1' })
  failure[item.label] = false
  totals[item.label] = null
  try {
    totals[item.label] = (
      await request<Page>('GET', item.path + '?' + params)
    ).data.total
  } catch {
    failure[item.label] = true
  }
}

onMounted(() => {
  void Promise.all(summaries.value.map(loadSummary))
})
</script>

<template>
  <section v-if="session.user" class="overview">
    <header class="overview-heading">
      <h1>工作概览</h1>
      <p>
        {{ roleNames[session.user.role] }} <span aria-hidden="true">/</span>
        {{ session.user.username }}
      </p>
    </header>
    <section class="surface summary" aria-labelledby="summary-heading">
      <h2 id="summary-heading">业务概况</h2>
      <div class="summary-grid">
        <article v-for="item in summaries" :key="item.label">
          <RouterLink :to="{ path: '/' + item.route, query: item.query }">
            <span>{{ item.label }}</span>
            <strong v-if="typeof totals[item.label] === 'number'">{{
              totals[item.label]
            }}</strong>
            <span v-else class="summary-state">{{
              failure[item.label] ? '读取失败' : '读取中…'
            }}</span>
          </RouterLink>
          <button
            v-if="failure[item.label]"
            type="button"
            class="link-button"
            @click="loadSummary(item)"
          >
            重试
          </button>
        </article>
      </div>
    </section>
    <div class="overview-panels" :class="{ 'has-recent': recent.length }">
      <section class="surface overview-list">
        <h2>常用业务</h2>
        <RouterLink
          v-for="page in recommended"
          :key="page.route"
          :to="'/' + page.route"
        >
          <span
            ><strong>{{ page.title }}</strong
            ><small>{{ page.description }}</small></span
          >
          <span aria-hidden="true">›</span>
        </RouterLink>
      </section>
      <section v-if="recent.length" class="surface overview-list recent">
        <h2>最近访问</h2>
        <RouterLink
          v-for="page in recent"
          :key="page.route"
          :to="'/' + page.route"
        >
          <span>{{ page.title }}</span><span aria-hidden="true">›</span>
        </RouterLink>
      </section>
    </div>
  </section>
</template>

<style scoped>
.overview {
  max-width: 1060px;
}
.overview-heading {
  padding: 14px 0 20px;
}
.overview-heading p {
  margin-top: 7px;
  color: var(--muted);
  font-size: 14px;
}
.overview-heading p span {
  margin: 0 6px;
  opacity: 0.6;
}
.summary {
  margin: 0 0 18px;
  overflow: hidden;
}
.summary h2 {
  padding: 13px 19px;
  font-size: 16px;
  border-bottom: 1px solid var(--line);
}
.summary-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr));
}
.summary-grid article + article {
  border-left: 1px solid var(--line);
}
.summary article > a {
  display: grid;
  gap: 3px;
  padding: 15px 19px;
}
.summary article > a:hover {
  background: #f5f7fb;
}
.summary article a > span {
  color: var(--muted);
  font-size: 13px;
}
.summary strong {
  font-size: 31px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  line-height: 1.18;
  color: var(--accent);
}
.summary-state {
  min-height: 37px;
}
.summary article > button {
  margin: 0 12px 8px;
}
@media (max-width: 580px) {
  .summary-grid article + article {
    border-left: 0;
    border-top: 1px solid var(--line);
  }
  .summary article > a {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 10px 15px;
  }
  .summary strong {
    font-size: 22px;
  }
  .summary-state {
    min-height: 0;
  }
}
.overview-panels {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}
.overview-panels.has-recent {
  grid-template-columns: minmax(0, 2fr) minmax(200px, 1fr);
}
.overview-list {
  max-width: 750px;
}
.overview-list h2 {
  padding: 15px 19px 12px;
  font-size: 16px;
}
.overview-list a {
  display: flex;
  justify-content: space-between;
  gap: 14px;
  align-items: center;
  padding: 14px 19px;
  border-top: 1px solid var(--line);
}
.overview-list a:hover {
  background: #f6f8fb;
  color: var(--accent);
}
.overview-list a:last-child {
  border-radius: 0 0 11px 11px;
}
.overview-list a > span:last-child {
  color: var(--muted);
  font-size: 20px;
  line-height: 1;
}
.overview-list strong {
  display: block;
  font-size: 15px;
}
.overview-list small {
  display: block;
  margin-top: 3px;
  font-size: 13px;
}
.recent a {
  font-size: 14px;
}
@media (max-width: 700px) {
  .overview-panels.has-recent {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
