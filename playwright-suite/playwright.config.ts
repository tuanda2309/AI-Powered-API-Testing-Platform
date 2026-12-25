import path from 'node:path';
import { defineConfig } from '@playwright/test';

const testDir = process.env.PLAYWRIGHT_TEST_DIR
  ? path.resolve(process.env.PLAYWRIGHT_TEST_DIR)
  : path.resolve(__dirname, './specs');

const htmlOutputDir = process.env.PLAYWRIGHT_HTML_OUTPUT_DIR
  ? path.resolve(process.env.PLAYWRIGHT_HTML_OUTPUT_DIR)
  : path.resolve(__dirname, '../playwright-report');

export default defineConfig({
  testDir,
  outputDir: process.env.PLAYWRIGHT_TEST_OUTPUT_DIR,
  testMatch: '**/*.api.spec.ts',
  timeout: 30_000,
  fullyParallel: false,
  workers: 1,
  retries: Number(process.env.PLAYWRIGHT_RETRIES || 0),
  reporter: [
    ['list'],
    ['html', { outputFolder: htmlOutputDir, open: 'never' }],
  ],
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL || 'https://minishop.ivshcm.com',
    extraHTTPHeaders: {
      Accept: 'application/json',
    },
  },
});
