module.exports = {
  parser: '@typescript-eslint/parser',
  parserOptions: {
    project: './tsconfig.json',
    tsconfigRootDir: __dirname,
  },
  plugins: ['@typescript-eslint'],
  extends: [
    'eslint:recommended',
    'plugin:@typescript-eslint/recommended',
    'plugin:@typescript-eslint/recommended-requiring-type-checking',
  ],
  rules: {
    '@typescript-eslint/explicit-function-return-type': 'warn',
    '@typescript-eslint/no-unused-vars': [
      'error',
      { argsIgnorePattern: '^_', ignoreRestSiblings: true },
    ],
    '@typescript-eslint/no-explicit-any': 'warn',
    '@typescript-eslint/prefer-nullish-coalescing': 'error',
    '@typescript-eslint/prefer-optional-chain': 'error',
    // Express route handlers are async functions passed where a void return is
    // expected; this is safe and idiomatic, so don't flag promise-returning args.
    '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: { arguments: false } }],
    'no-console': ['warn', { allow: ['warn', 'error'] }],
  },
  env: {
    node: true,
    es2020: true,
  },
  overrides: [
    {
      // Test files are excluded from the build tsconfig; lint them against the
      // test tsconfig so typed linting can resolve them. Relax type-noisy rules
      // that are impractical for tests using mocks and supertest's `any` bodies.
      files: ['**/*.test.ts', '**/*.spec.ts', '**/__tests__/**/*.ts'],
      parserOptions: {
        project: './tsconfig.test.json',
      },
      rules: {
        '@typescript-eslint/explicit-function-return-type': 'off',
        '@typescript-eslint/no-explicit-any': 'off',
        '@typescript-eslint/no-unsafe-member-access': 'off',
        '@typescript-eslint/no-unsafe-assignment': 'off',
        '@typescript-eslint/no-unsafe-argument': 'off',
        '@typescript-eslint/no-unsafe-call': 'off',
        '@typescript-eslint/no-unsafe-return': 'off',
        '@typescript-eslint/unbound-method': 'off',
        '@typescript-eslint/require-await': 'off',
        '@typescript-eslint/no-unnecessary-type-assertion': 'off',
        // jest.isolateModules / resetModules need require() to reload a module.
        '@typescript-eslint/no-require-imports': 'off',
      },
    },
    {
      // The migration CLI reports to stdout, and the opt-in testnet suites print
      // account keys and transaction hashes for checking on a block explorer.
      files: ['src/db/migrate.ts', '**/*.testnet.test.ts'],
      rules: {
        'no-console': 'off',
      },
    },
  ],
  ignorePatterns: ['dist/', 'node_modules/', 'jest.config.js', 'src/contracts/generated/'],
};
