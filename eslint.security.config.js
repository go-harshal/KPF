// Static security analysis (PRD 21.1), separate from the style lint: `npm run security:sast`.
// Off on purpose, after review: object-injection and non-literal-fs-filename flag every indexed read and every path this code builds
// itself; unsafe-regex is replaced by the exact check in tools/security/check-regex.mjs; possible-timing-attacks fires on any
// variable named "password" (secret comparisons use timingSafeEqual); non-literal-regexp inputs are escaped where they come from users.
import nounsanitized from 'eslint-plugin-no-unsanitized';
import security from 'eslint-plugin-security';
import globals from 'globals';

const off = ['object-injection', 'non-literal-fs-filename', 'unsafe-regex', 'possible-timing-attacks', 'non-literal-regexp'];

export default [
  // Tests do not ship, and some hold hostile text on purpose.
  {
    ignores: [
      '**/node_modules/**',
      '**/.next/**',
      '**/build/**',
      '**/test/**',
      '**/__tests__/**',
      'apps/mobile/vendor/**',
      'apps/mobile/android/**',
      'apps/mobile/ios/**',
    ],
  },
  {
    files: ['**/*.{js,mjs,jsx}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.node, ...globals.browser },
    },
    plugins: { security, 'no-unsanitized': nounsanitized },
    rules: {
      // the preset only warns; here every finding fails the run
      ...Object.fromEntries(Object.keys(security.configs.recommended.rules).map((r) => [r, 'error'])),
      ...Object.fromEntries(off.map((r) => [`security/detect-${r}`, 'off'])),
      'no-unsanitized/method': 'error',
      'no-unsanitized/property': 'error',
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
    },
    // Comments meant for the style lint must not switch a security rule off, or fail this run.
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'off' },
  },
];
