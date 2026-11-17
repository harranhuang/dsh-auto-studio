import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// 开发时把 /v1 代理到本机云端 API；生产构建产物由云端 API 容器直接提供。
export default defineConfig({
  plugins: [react()],
  server: { port: 5174, proxy: { '/v1': 'http://127.0.0.1:8080' } },
  build: { outDir: 'dist', chunkSizeWarningLimit: 2500 },
})
