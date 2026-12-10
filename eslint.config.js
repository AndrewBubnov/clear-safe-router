import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default tseslint.config(
  { ignores: ['node_modules/**', 'dist/**', 'dist-playground/**', 'coverage/**', 'playwright-report/**', 'test-results/**', 'playground/routeTree.gen.ts', '.research/**'] },
  {
    files: ['**/*.{js,mjs}'],
    rules: {
      'no-debugger': 'error',
      'no-duplicate-imports': 'error',
      'no-unreachable': 'error',
      'no-constant-condition': 'error',
    },
  },
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // The library has deliberate `any` seams (ElementProps handlers that must
      // forward to arbitrary host elements, internal lazy/cast bridges); keep
      // them visible as warnings instead of rewriting public types for lint.
      '@typescript-eslint/no-explicit-any': 'warn',
    },
  },
  {
    // Test fixtures call hooks in lowercase `component:` props, renderHook
    // callbacks and top-level type probes, and mirror the permissive internal
    // route shapes with `any` throughout — rules-of-hooks/explicit-any would
    // only flag fixture conventions, so they stay off for tests. Everything
    // else (unused vars, etc.) still applies.
    files: ['tests/**/*.{ts,tsx}'],
    rules: {
      'react-hooks/rules-of-hooks': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
);
