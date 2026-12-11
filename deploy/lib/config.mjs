// 部署公共库：加载本地密钥 + 全局常量
import fs from 'node:fs'
import path from 'node:path'
import url from 'node:url'

const __dirname = path.dirname(url.fileURLToPath(import.meta.url))
export const DEPLOY_DIR = path.resolve(__dirname, '..')
export const ROOT = path.resolve(DEPLOY_DIR, '..')
export const SRC = path.join(ROOT, 'project-workbench')
export const FC_SRC = path.join(ROOT, 'fc')
export const BUILD = path.join(DEPLOY_DIR, 'build')

export function loadEnv() {
  const fp = path.join(DEPLOY_DIR, '.env.local')
  const env = {}
  for (const line of fs.readFileSync(fp, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
    if (m) env[m[1]] = m[2].trim()
  }
  return env
}

export const ENV = loadEnv()

export const CFG = {
  accountId: '<ALIYUN_ACCOUNT_ID>',
  region: 'cn-hongkong',
  fcEndpoint: '<ALIYUN_ACCOUNT_ID>.cn-hongkong.fc.aliyuncs.com',
  fcFunction: 'project-workbench',
  ossBucket: 'clawshell-vault',
  ossEndpoint: 'oss-cn-hongkong.aliyuncs.com',
  ossPrefix: 'workbench',
  domain: 'wb.example.com',
  publicOrigin: 'https://wb.example.com',
  ramUser: 'workbench-fc-reader',
  ramPolicy: 'workbench-oss-read',
  supabaseUrl: ENV.SUPABASE_URL,
}
