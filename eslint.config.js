import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'

// The repo shipped an `eslint .` script without ESLint or a config, so
// `npm run lint` failed with "eslint: not found". This flat config covers the
// React frontend, the service worker and the Cloudflare worker.

// ESLint 9 does not mark JSX component tags as used without eslint-plugin-react.
// Calling markVariableAsUsed on JSXOpeningElement roots keeps real unused
// component/icon imports flagged while eliminating false-positive warnings.
const jsxUsesVarsPlugin = {
  rules: {
    'jsx-uses-vars': {
      meta: { type: 'problem', schema: [] },
      create(context) {
        const sourceCode = context.sourceCode
        return {
          JSXOpeningElement(node) {
            let target = node.name
            while (target && target.type === 'JSXMemberExpression') {
              target = target.object
            }
            if (target && target.type === 'JSXIdentifier' && /^[A-Z_$]/.test(target.name)) {
              sourceCode.markVariableAsUsed(target.name, target)
            }
          },
        }
      },
    },
  },
}

export default [
  {
    ignores: [
      'dist/',
      'ludo-lab/dist/',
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
      'local-jsx': jsxUsesVarsPlugin,
    },
    rules: {
      ...js.configs.recommended.rules,
      ...reactHooks.configs.recommended.rules,
      'local-jsx/jsx-uses-vars': 'error',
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
