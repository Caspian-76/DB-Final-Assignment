import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'API_')
  const target =
    process.env.API_TARGET ||
    env.API_TARGET ||
    (mode === 'mock' ? 'http://127.0.0.1:8082' : 'http://127.0.0.1:8080')
  return {
    plugins: [vue()],
    server: { proxy: { '/api/v1/': { target, changeOrigin: true } } },
  }
})
