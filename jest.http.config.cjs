const baseConfig = require('./jest.config.cjs');

/** @type {import('jest').Config} */
module.exports = {
  ...baseConfig,
  testRegex: '/test/http/.*\\.spec\\.ts$',
  testPathIgnorePatterns: ['/node_modules/'],
  setupFiles: [],
  testTimeout: 30000,
};
