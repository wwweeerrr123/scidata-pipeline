#!/usr/bin/env node
// Build or verify a deterministic SHA-256 audit manifest for the real artifacts
// that feed the 0.3.25+ floating dashboard. Read-only: it never edits data files.
//
// Usage:
//   node scripts/audit.mjs --write   # (re)write bench/audit-<version>.json
//   node scripts/audit.mjs --check   # verify every recorded file still matches

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const PLUGIN_DIR = resolve(SCRIPT_DIR, '..')
const REPO_DIR = resolve(PLUGIN_DIR, '..')
const pkg = JSON.parse(readFileSync(resolve(PLUGIN_DIR, 'package.json'), 'utf8'))
const AUDIT_PATH = resolve(PLUGIN_DIR, `bench/audit-${pkg.version}.json`)

const FILES = [
  { path: 'bench/quality/demo-audit.json', label: '只读实时审计快照 demo-audit.json（scidata_pipeline audit）' },
  { path: 'bench/quality/demo-summary.json', label: 'demo 运行 summary 产物 1.0.4' },
  { path: 'bench/quality/results-0.3.0.json', label: '离线合成质量基准原始结果（0.3.0 冻结）' },
  { path: 'bench/quality/contract-demo.yaml', label: 'Profile 契约 contract-demo.yaml' },
  { path: 'bench/quality/validation-demo.json', label: 'validate --baseline 校验输出' },
  { path: 'bench/quality/demo-run-manifest.json', label: '运行 manifest（确定性指纹）' },
  { path: 'dsh-plugin/bench/results-0.3.5.json', label: '插件 vs CLI 基准 0.3.5（0.3.25 沿用基线）' },
  { path: 'dsh-plugin/bench/results-load-0.3.24.json', label: '加载 / 内存对比 0.3.24（真实 A/B：0.3.23 vs 0.3.24，0.3.25 沿用基线）' },
  { path: 'dsh-plugin/bench/interaction-0.3.24.json', label: '交互对比 0.3.24（真实回环服务 + 浮窗，0.3.25 沿用基线）' },
  { path: 'dsh-plugin/bench/floating-0.3.5.json', label: '系统浮窗原生窗口 / 进程 / 包体实测 0.3.5（0.3.25 沿用基线）' },
  { path: 'dsh-plugin/bench/video-0.3.13.json', label: '数据面板多视频播放列表 UAT 0.3.13（0.3.25 沿用基线；真实 DSH 加载 / 随机切换 / 深浅色 / 移动端 / 降级 / 任务面板叠加）' },
  { path: 'dsh-plugin/floating/media/dashboard-01.mp4', label: '数据面板播放列表视频 1/15（外置媒体包 media-v1.0.0 源文件；npm 按需下载缓存，不随包发布）' },
  { path: 'dsh-plugin/floating/media/dashboard-02.mp4', label: '数据面板播放列表视频 2/15（外置媒体包 media-v1.0.0 源文件；不随 npm 包发布）' },
  { path: 'dsh-plugin/floating/media/dashboard-03.mp4', label: '数据面板播放列表视频 3/15（外置媒体包 media-v1.0.0 源文件；不随 npm 包发布）' },
  { path: 'dsh-plugin/floating/media/dashboard-04.mp4', label: '数据面板播放列表视频 4/15（外置媒体包 media-v1.0.0 源文件；不随 npm 包发布）' },
  { path: 'dsh-plugin/floating/media/dashboard-05.mp4', label: '数据面板播放列表视频 5/15（外置媒体包 media-v1.0.0 源文件；不随 npm 包发布）' },
  { path: 'dsh-plugin/floating/media/dashboard-06.mp4', label: '数据面板播放列表视频 6/15（外置媒体包 media-v1.0.0 源文件；不随 npm 包发布）' },
  { path: 'dsh-plugin/floating/media/dashboard-07.mp4', label: '数据面板播放列表视频 7/15（外置媒体包 media-v1.0.0 源文件；不随 npm 包发布）' },
  { path: 'dsh-plugin/bench/media-expansion-0.3.30.json', label: '0.3.30 新增 8 段外置媒体记录（源文件名/字节/SHA-256/Release URL/Chrome 播放探测，不随 npm 包发布）' },
  { path: 'dsh-plugin/floating/media-manifest.json', label: '外置媒体清单（15 段字节/SHA-256：旧 7 段 media-v1.0.0 主 URL+同 tag raw 回退，新 8 段 media-v1.1.0 主 URL；npm 按需下载缓存）' },
  { path: 'examples/sample_raw.csv', label: '只读输入样本 sample_raw.csv（折线/树状图/气泡图数据源）' },
  { path: 'dsh-plugin/src/version.ts', label: '插件版本声明' },
  { path: 'dsh-plugin/package.json', label: '插件 manifest' },
]

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

function digest(entry) {
  const full = resolve(REPO_DIR, entry.path)
  if (!existsSync(full)) throw new Error(`missing audited artifact: ${entry.path}`)
  const buffer = readFileSync(full)
  return {
    path: entry.path,
    label: entry.label,
    sha256: sha256(buffer),
    bytes: buffer.length,
    verified: true,
  }
}

const args = process.argv.slice(2)
const checkOnly = args.includes('--check')

if (checkOnly) {
  if (!existsSync(AUDIT_PATH)) {
    console.error(`missing bench/audit-${pkg.version}.json; run node scripts/audit.mjs --write`)
    process.exit(1)
  }
  const audit = JSON.parse(readFileSync(AUDIT_PATH, 'utf8'))
  if (audit.pluginVersion !== pkg.version) {
    console.error(`audit version mismatch: audit=${audit.pluginVersion} package=${pkg.version}`)
    process.exit(1)
  }
  const expectedPaths = FILES.map((file) => file.path)
  const recordedPaths = (audit.files || []).map((file) => file.path)
  if (JSON.stringify(expectedPaths) !== JSON.stringify(recordedPaths)) {
    console.error('audit file list is out of date; run node scripts/audit.mjs --write')
    process.exit(1)
  }
  let failed = 0
  for (const record of audit.files || []) {
    const full = resolve(REPO_DIR, record.path)
    if (!existsSync(full)) {
      console.error(`MISSING ${record.path}`)
      failed += 1
      continue
    }
    const buffer = readFileSync(full)
    const actual = sha256(buffer)
    if (actual !== record.sha256 || buffer.length !== record.bytes) {
      console.error(`MISMATCH ${record.path}: expected ${record.sha256} (${record.bytes} B), got ${actual} (${buffer.length} B)`)
      failed += 1
    }
  }
  if (failed > 0) process.exit(1)
  console.log(`audit ok: ${audit.files.length}/${audit.files.length} files verified (${audit.algorithm}, plugin ${audit.pluginVersion})`)
  process.exit(0)
}

const files = FILES.map(digest)
const audit = {
  schema: 'scidata-audit/v1',
  pluginVersion: pkg.version,
  algorithm: 'sha256',
  generatedAt: new Date().toISOString(),
  checked: files.length,
  total: files.length,
  ok: true,
  note: '哈希在本地由 scripts/audit.mjs 核对；同一输入 + 配置 + 版本可复现同一运行指纹。审计只读，不修改数据。',
  files,
}
writeFileSync(AUDIT_PATH, `${JSON.stringify(audit, null, 2)}\n`)
console.log(`wrote bench/audit-${pkg.version}.json (${files.length} files, plugin ${pkg.version})`)