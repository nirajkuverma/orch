// @ts-check
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/drizzle/**',
      '**/*.config.ts',
      '**/*.config.js',
      // Framework wrappers & the WordPress plugin ship as separate packages
      // with their own toolchains (React/Vue/Angular/PHP); not linted here.
      'packages/sdk-react/**',
      'packages/sdk-vue/**',
      'packages/sdk-angular/**',
      'packages/wp-plugin/**',
      // k6 load-test scripts run under the k6 runtime, not Node/TS.
      'packages/backend/loadtest/**',
    ],
  },
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
);
