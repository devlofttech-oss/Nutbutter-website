import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/test/setup.js',
    // test/firestore-rules.test.mjs drives the Firestore emulator directly and
    // is run by `npm run test:rules`, not by vitest.
    exclude: ['node_modules/**', 'dist/**', 'functions/**', 'test/**'],
    css: true,
    coverage: {
      reporter: ['text', 'html'],
      exclude: ['dist/**', 'node_modules/**', 'src/test/**'],
    },
  },
})
