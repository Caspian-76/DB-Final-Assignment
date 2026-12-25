<script setup lang="ts">
defineProps<{ title: string; message: string }>()
</script>
<template>
  <section class="surface notice-page">
    <h1>{{ title }}</h1>
    <p>{{ message }}</p>
    <RouterLink class="secondary" to="/">返回工作台</RouterLink>
  </section>
</template>
