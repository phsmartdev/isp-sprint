import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
 testDir:'./tests/visual', timeout:60_000, workers:2, retries:0,
 expect:{timeout:20_000}, // a primeira visita compila a tela
 use:{baseURL:'http://127.0.0.1:5173',trace:'retain-on-failure',...devices['Desktop Chrome']},
 webServer:{command:'pnpm --filter @isp/web dev --host 127.0.0.1',url:'http://127.0.0.1:5173',reuseExistingServer:false,timeout:120_000},
 reporter:'list',
 outputDir:'test-results/marketing-visual',
});
