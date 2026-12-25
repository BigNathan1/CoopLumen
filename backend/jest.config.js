/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/__tests__/**/*.ts', '**/*.test.ts', '**/*.spec.ts'],
  testPathIgnorePatterns: ['/node_modules/'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: 'tsconfig.test.json' }],
    // pdfmake 0.3 loads pdfkit, whose font and image dependencies ship only as
    // ES modules. Transpile just those packages to CommonJS for Jest.
    '^.+\\.js$': [
      'ts-jest',
      {
        tsconfig: { allowJs: true, module: 'commonjs', esModuleInterop: true },
        isolatedModules: true,
      },
    ],
  },
  // Ignore node_modules except the ES-module packages above, judged by the
  // innermost package because pdfmake and pdfkit nest their own @noble copies.
  transformIgnorePatterns: [
    '/node_modules/(?!(?:@noble/hashes|@noble/ciphers|fontkit|restructure|unicode-properties|unicode-trie|brotli|dfa|linebreak|png-js)/)[^/]+/(?!.*node_modules/)',
  ],
  collectCoverageFrom: ['src/**/*.ts', '!src/**/*.d.ts', '!src/index.ts', '!src/db/migrate.ts'],
  coverageDirectory: 'coverage',
  coverageReporters: ['text', 'lcov', 'html'],
  coverageThreshold: {
    global: {
      branches: 70,
      functions: 70,
      lines: 70,
      statements: 70,
    },
  },
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
    // unicode-properties reads its data file through import.meta.url on Node,
    // which CommonJS cannot express; its browser build embeds the same data.
    '^#binary-trie$': '<rootDir>/node_modules/unicode-properties/binaryTrie.browser.js',
  },
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
  // Detect async operations that prevent Jest from exiting cleanly
  detectOpenHandles: true,
  // Force exit after test completion to prevent hanging (use with detectOpenHandles)
  forceExit: false,
};
