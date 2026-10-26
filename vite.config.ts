import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import devServer, { defaultOptions } from '@hono/vite-dev-server'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // Give the Hono API (it runs in this Node process) the variables in .env and
  // .env.local, e.g. DATABASE_URL. Values already in the environment win. The
  // browser bundle is unaffected: it still only sees VITE_-prefixed variables.
  for (const [key, value] of Object.entries(loadEnv(mode, process.cwd(), ''))) {
    process.env[key] ??= value
  }

  return {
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
  }
})
