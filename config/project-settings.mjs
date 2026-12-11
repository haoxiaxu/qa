import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const local = fs.existsSync(path.join(root, '.env')) ? dotenv.parse(fs.readFileSync(path.join(root, '.env'))) : {}
export const PROJECT_CONFIG_FILE = process.env.QA_PROJECT_CONFIG || local.QA_PROJECT_CONFIG || ''
export const PROJECT_CONFIG = PROJECT_CONFIG_FILE ? JSON.parse(fs.readFileSync(path.resolve(root, PROJECT_CONFIG_FILE), 'utf8')) : {}
if (!PROJECT_CONFIG || typeof PROJECT_CONFIG !== 'object' || Array.isArray(PROJECT_CONFIG)) throw new Error('QA_PROJECT_CONFIG 必须是 JSON 对象')
if (PROJECT_CONFIG.modules && (!Object.keys(PROJECT_CONFIG.modules).length || Object.entries(PROJECT_CONFIG.modules).some(([key, value]) =>
  !/^[A-Z]{2,10}$/.test(key) || !value?.name || !Array.isArray(value.pages || [])))) throw new Error('项目 modules 必须包含合法前缀和 name；pages 为可选数组')
