<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { ApiError, login } from '../api'
const router = useRouter()
const username = ref(''),
  password = ref(''),
  busy = ref(false),
  error = ref('')
async function enter() {
  busy.value = true
  error.value = ''
  try {
    await login({ username: username.value.trim(), password: password.value })
    await router.replace('/')
  } catch (failure) {
    const e = failure as ApiError
    error.value = [
      e.message,
      ...Object.values(e.fields ?? {}),
      e.requestId ? '请求号 ' + e.requestId : '',
    ]
      .filter(Boolean)
      .join(' · ')
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <main class="login-layout">
    <section class="login-brand">
      <span class="brand-mark">人</span>
      <h1>人事工作台</h1>
      <p>组织、人事与考勤业务集中办理。</p>
    </section>
    <section class="login-form">
      <h2>账号登录</h2>
      <p class="muted">使用分配给你的工作账号。</p>
      <form @submit.prevent="enter">
        <label
          >用户名<input
            v-model="username"
            required
            maxlength="64"
            autocomplete="username"
            autofocus
        /></label>
        <label
          >密码<input
            v-model="password"
            required
            maxlength="72"
            type="password"
            autocomplete="current-password"
        /></label>
        <p v-if="error" role="alert" class="feedback error">{{ error }}</p>
        <button class="primary" :disabled="busy">
          {{ busy ? '登录中…' : '登录' }}
        </button>
      </form>
    </section>
  </main>
</template>
