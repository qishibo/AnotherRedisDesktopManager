module.exports = {
  // Pure-logic tests default to the node environment. Files that need
  // localStorage/DOM (e.g. storage.js tests) can opt into jsdom per-file with
  // a `/** @jest-environment jsdom */` docblock.
  testEnvironment: 'node',
  testMatch: ['<rootDir>/tests/**/*.spec.js'],
  moduleFileExtensions: ['js', 'json', 'vue', 'node'],
  // Ignore build output / packaging templates (they contain duplicate package.json).
  modulePathIgnorePatterns: ['<rootDir>/dist/', '<rootDir>/pack/'],
  // Mirror the webpack `@ -> src` alias.
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
  },
  // Reuse the existing babel.config.json (ESM + JSX) for transforming tests.
  transform: {
    '^.+\\.js$': 'babel-jest',
    '^.+\\.vue$': '@vue/vue2-jest',
  },
};
