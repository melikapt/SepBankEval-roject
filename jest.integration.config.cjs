const baseConfig = require('./jest.config.cjs');

/** @type {import('jest').Config} */
module.exports = {
  ...baseConfig,
  testRegex: '/test/integration/.*\\.spec\\.ts$',
  testPathIgnorePatterns: ['/node_modules/'],
  setupFiles: [],
  testTimeout: 30000,
};
