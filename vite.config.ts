import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import devServer, { defaultOptions } from '@hono/vite-dev-server'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    devServer({
      entry: 'src/server/index.ts',
      exclude: [
        /^(?!\/api\/).*$/,
        ...defaultOptions.exclude,
      ],
    }),
  ],
})
