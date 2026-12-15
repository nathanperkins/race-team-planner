import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import path from 'path'

const SHARED_EXCLUDES = [
  'node_modules/**',
  '.next/**',
  'lib/generated/prisma/**',
  'e2e/**',
  '.features-gen/**',
  '**/*.integration.test.ts',
]

const DOM_TS_TESTS = ['app/admin/useUnsavedCustomEventGuard.test.ts', 'lib/calendar-utils.test.ts']

export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    env: {
      TZ: 'America/Los_Angeles',
      CLUB_NAME: '',
      IRACEPLAN_API_KEY: '',
    },
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          include: ['**/*.test.ts'],
          exclude: [...SHARED_EXCLUDES, ...DOM_TS_TESTS],
          setupFiles: [],
        },
      },
      {
        extends: true,
        test: {
          name: 'jsdom',
          environment: 'jsdom',
          include: ['**/*.test.tsx', ...DOM_TS_TESTS],
          exclude: SHARED_EXCLUDES,
          setupFiles: ['./vitest.setup.ts'],
        },
      },
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      exclude: [
        'node_modules/**',
        '.next/**',
        'lib/generated/prisma/**',
        'e2e/**',
        '.features-gen/**',
        '*.config.{js,mjs,ts,mts}',
        'instrumentation.ts',
        'prisma/**',
        'app/api/**', // Often just wrappers for actions
      ],
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './'),
    },
  },
})
