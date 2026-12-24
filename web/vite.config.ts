import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import deployment from './vercel.json' with { type: 'json' }

export default defineConfig({
  plugins: [react()],
  preview: {
    headers: Object.fromEntries(deployment.headers.flatMap(rule => rule.headers.map(({ key, value }) => [key, value]))),
  },
})
