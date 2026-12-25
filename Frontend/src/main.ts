import { createApp } from 'vue'
import { createRouter, createWebHistory } from 'vue-router'
import App from './App.vue'
import Login from './views/Login.vue'
import Dashboard from './views/Dashboard.vue'
import Workspace from './views/Workspace.vue'
import Notice from './views/Notice.vue'
import {
  allowed,
  recordVisit,
  resources,
  settings,
  type Resource,
} from './resources'
import { onUnauthorized, restore, session } from './api'
import './style.css'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/login', component: Login },
    { path: '/', component: Dashboard },
    ...[...resources, settings].map((page) => ({
      path: '/' + page.route,
      component: Workspace,
      props: { page },
      meta: { page },
    })),
    {
      path: '/service-unavailable',
      component: Notice,
      props: { title: '服务暂不可用', message: '检查后端连接后可重新加载。' },
    },
    {
      path: '/:rest(.*)*',
      component: Notice,
      props: { title: '页面不存在', message: '请通过工作台导航访问功能。' },
    },
  ],
})
router.beforeEach(async (to) => {
  if (to.path === '/service-unavailable') return true
  try {
    await restore()
  } catch {
    return '/service-unavailable'
  }
  if (!session.user) return to.path === '/login' ? true : '/login'
  if (to.path === '/login') return '/'
  return true
})
router.afterEach((to, _from, failure) => {
  const page = to.meta.page as Resource | undefined
  const user = session.user
  if (!failure && user && page && page !== settings && allowed(user, page))
    recordVisit(user.id, page.route)
})
onUnauthorized(() => {
  if (router.currentRoute.value.path !== '/login') void router.replace('/login')
})
createApp(App).use(router).mount('#app')
