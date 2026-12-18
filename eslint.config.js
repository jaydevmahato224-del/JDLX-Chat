import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'

// The repo shipped an `eslint .` script without ESLint or a config, so
// `npm run lint` failed with "eslint: not found". This flat config covers the
// React frontend, the service worker and the Cloudflare worker.

export default [
  {
    ignores: [
      'dist/',
      '.vercel/',
      'android/',
      'admin-panel/',
      'node_modules/',
      'public/downloads/',
    ],
  },
  {
    files: ['**/*.{js,jsx,mjs}'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: {
        ...globals.browser,
        ...globals.node,
        ...globals.serviceworker,
      },
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...js.configs.recommended.rules,
      ...reactHooks.configs.recommended.rules,
      // The codebase uses `catch {}` / intentionally unused placeholders in
      // several places; keep the meaningful checks as warnings so the script
      // reports them without failing the build on legacy style.
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-unused-vars': [
        'warn',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrors: 'none',
        },
      ],
      'react-refresh/only-export-components': 'warn',
    },
  },
]
