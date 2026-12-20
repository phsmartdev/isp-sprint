import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
 testDir:'./tests/visual', timeout:45_000, workers:2, retries:0,
 use:{baseURL:'http://127.0.0.1:5173',trace:'retain-on-failure',...devices['Desktop Chrome']},
 webServer:{command:'pnpm --filter @isp/web dev --host 127.0.0.1',url:'http://127.0.0.1:5173',reuseExistingServer:false,timeout:120_000},
 reporter:'list',
 outputDir:'test-results/marketing-visual',
});
