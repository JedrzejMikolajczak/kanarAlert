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
  prettier,
);
