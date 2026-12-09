import { defineConfig } from '@playwright/test'
import regression from './playwright.config'

/**
 * 快照采集专用配置：只跑 agents/tests/snapshot.spec.ts。
 *
 * 与 playwright.agents.config.ts 分开，是为了不把采集混进探索种子（seed）那条链路：
 * 两者共用同一套登录夹具与 baseURL，但产物目录与超时口径不同。
 */
export default defineConfig({
  ...regression,
  testDir: './agents/tests',
  outputDir: './reports/agents/snapshot-artifacts',
  reporter: [['list']],
  workers: 1,
  timeout: 90000,
  projects: [{
    name: 'snapshot',
    testMatch: /snapshot\.spec\.ts$/,
    use: { ...regression.use, viewport: { width: 1600, height: 900 }, trace: 'off', screenshot: 'off' }
  }]
})