import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [
      { find: /^clear-safe-router$/, replacement: '/src/index.tsx' },
      { find: /^clear-safe-router\/(.+)$/, replacement: '/src/$1' },
      { find: /^@\/(.+)$/, replacement: '/playground/$1' },
    ],
  },
  test: {
    environment: 'jsdom',
    include: ['tests/unit/**/*.test.ts', 'tests/unit/**/*.test.tsx', 'tests/integration/**/*.test.tsx'],
    coverage: {
      provider: 'v8',
      // Library sources only, including files no test imports yet: an honest
      // denominator is the point of the report (uncovered files show as 0%).
      include: ['src/**/*.{ts,tsx}'],
      all: true,
      reporter: ['text-summary', 'html'],
    },
  },
});
