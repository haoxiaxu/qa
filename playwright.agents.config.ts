import { defineConfig } from '@playwright/test'
import regression from './playwright.config'

/** Exploration has its own seed and artifacts; it never counts as regression coverage. */
export default defineConfig({
  ...regression,
  testDir: './agents/tests',
  outputDir: './reports/agents/browser-artifacts',
  reporter: [['list']],
  workers: 1,
  projects: [{ name: 'agents', testMatch: /seed\.spec\.ts$/, use: { ...regression.use, viewport: {width:1600,height:900}, trace:'retain-on-failure' } }]
})
