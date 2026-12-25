<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { logout, session } from './api'
import { roleNames } from './contract'
import { allowed, resources } from './resources'

const router = useRouter()
const route = useRoute()
const group = computed(
  () => (route.meta.page as { group: string } | undefined)?.group,
)
const open = ref(false)
const busy = ref(false)
const failure = ref('')
const links = computed(() => {
  const groups = new Map<string, typeof resources>()
  if (session.user)
    for (const page of resources.filter((p) => allowed(session.user!, p)))
      groups.set(page.group, [...(groups.get(page.group) || []), page])
  return groups
})
async function exit() {
  busy.value = true
  failure.value = ''
  try {
    await logout()
    await router.replace('/login')
  } catch (error) {
    failure.value = (error as Error).message
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <RouterView v-if="!session.user" />
  <div v-else class="shell">
    <aside class="sidebar" :class="{ open }">
      <RouterLink to="/" class="brand" @click="open = false"
        ><span class="wordmark" aria-hidden="true">人</span
        ><span>人事工作台</span></RouterLink
      >
      <nav aria-label="主导航">
        <RouterLink to="/" class="home" @click="open = false"
          >工作概览</RouterLink
        >
        <section v-for="[group, pages] in links" :key="group">
          <h2>{{ group }}</h2>
          <RouterLink
            v-for="page in pages"
            :key="page.route"
            :to="'/' + page.route"
            @click="open = false"
            >{{ page.title }}</RouterLink
          >
        </section>
      </nav>
    </aside>
    <div class="main-shell">
      <header class="topbar">
        <button
          class="menu secondary"
          type="button"
          :aria-expanded="open"
          @click="open = !open"
        >
          菜单
        </button>
        <nav class="breadcrumb" aria-label="当前位置">
          <RouterLink v-if="group" to="/">工作台</RouterLink>
          <span v-if="group" aria-hidden="true">/</span>
          <span>{{ group ?? '工作台' }}</span>
        </nav>
        <div class="account">
          <span
            >{{ session.user.username
            }}<small>{{ roleNames[session.user.role] }}</small></span
          >
          <RouterLink class="secondary small" to="/settings"
            >账号安全</RouterLink
          ><button class="secondary small" :disabled="busy" @click="exit">
            退出
          </button>
        </div>
      </header>
      <main>
        <p v-if="failure" class="feedback error" role="alert">{{ failure }}</p>
        <RouterView :key="$route.fullPath" />
      </main>
    </div>
  </div>
</template>
