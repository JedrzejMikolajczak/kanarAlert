import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.expo/**',
      '**/web-build/**',
      '**/coverage/**',
      '**/expo-env.d.ts',
      'AGENTS.md',
      'CLAUDE.md',
      'backlog.md',
      '.agents/**',
      '.claude/**',
      'scripts/agents/**',
      'docs/agent-workflow.md',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'CallExpression[callee.object.name="Date"][callee.property.name="now"]',
          message: 'Użyj zegara aplikacji (clock.now()) zamiast Date.now().',
        },
        {
          selector: 'NewExpression[callee.name="Date"][arguments.length=0]',
          message: 'Użyj zegara aplikacji (clock.now()) zamiast new Date() bez argumentów.',
        },
      ],
    },
  },
  {
    files: ['apps/api/src/clock.ts', 'apps/mobile/src/api/clock.ts', 'apps/admin/src/clock.ts'],
    rules: {
      'no-restricted-syntax': 'off',
    },
  },
  prettier,
);
