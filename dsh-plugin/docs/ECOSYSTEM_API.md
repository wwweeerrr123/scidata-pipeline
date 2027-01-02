# DSH 生态接口（0.3.40）

`dsh-scidata-plugin@0.3.40` 在保持现有 4 个工具（`scidata_demo` / `scidata_run` / `scidata_validate` / `scidata_feedback`）、内嵌纯视频数据面板、独立悬浮窗、只读审计与确认后才清洗不变的前提下，提供可由其他 DSH 插件、命令或报告生成器结构化复用的只读友好接口。Python 核心同步升至 `1.1.0`（`scidata-api/v1`，见仓库根目录 [`docs/api.md`](../../docs/api.md)）。

## 1. 契约

| 接口 | schema | 读/写 | 说明 |
| --- | --- | --- | --- |
| 只读审计快照 | `scidata-audit/v1` | 只读 | `/scidata-audit [snapshot]` 与宿主审计产物（`summary.json` / `manifest.json` / `validation.json`）整理结果 |
| 结构化审计卡片 | `scidata-audit-card/v1` | 只读 | 由快照纯函数转换，适合卡片渲染、报告生成、其他插件消费 |
| 生态服务 | `scidata-ecosystem/v1` | 读操作为只读；`demo` / `run` / `validate` 委托同一 Python CLI 适配器 | 冻结服务对象，带 `readonly: true` |
| Python 核心 API | `scidata-api/v1` | `audit` / `profile` / `validate` 只读；`run` 显式清洗 | 见根目录 [`docs/api.md`](../../docs/api.md) |

审计入口不会写文件、不会触发清洗；`run` / `demo` / `validate` 与 DSH 工具使用同一套执行适配（`src/scidata/execution.ts`）和 Python 核心 CLI，参数、超时、输出截断、错误映射完全一致。

## 2. 三种接入方式

### 2.1 Cordis 服务（插件运行时）

`index.ts` 的 `apply()` 在宿主上下文支持 `ctx.provide` 时注册服务名 `scidata`：

```ts
import type { Context } from '@deepseek-ai/cordis'
import type { ScidataEcosystemService } from 'dsh-scidata-plugin'

export const inject = ['scidata'] as const

export function apply(ctx: Context): void {
  const scidata = (ctx as unknown as { scidata: ScidataEcosystemService }).scidata
  ctx.effect(() => {
    let cancelled = false
    void scidata.auditCard().then((card) => {
      if (!cancelled) {
        // card.sections.gates / card.sections.cleaning / card.sections.evidence / card.markdown
      }
    })
    return () => { cancelled = true }
  })
}
```

服务随插件卸载由 `ctx.effect` 自动释放。轻量单元测试上下文没有 `provide` 时不会报错，也不会注册服务。

### 2.2 编程式组装

```ts
import { SciDataCli, createScidataBundle } from 'dsh-scidata-plugin'

const bundle = createScidataBundle({ env: process.env })
try {
  const card = await bundle.ecosystem.auditCard()
  console.log(card.schema, card.available, card.sections.gates.overall)
  // 与 DSH 工具相同的结构化执行入口：
  const result = await bundle.ecosystem.validate({ config: 'configs/demo.yaml' })
  console.log(result.kind)
} finally {
  bundle.dispose()
}
```

`bundle.ecosystem` 与别名 `bundle.api` 指向同一个冻结对象。也可以直接调用纯函数：

```ts
import { AUDIT_CARD_SCHEMA, buildAuditCard, formatAuditCardMarkdown } from 'dsh-scidata-plugin'

const card = buildAuditCard(snapshotFromAnywhere)
console.log(AUDIT_CARD_SCHEMA, card.readonly, formatAuditCardMarkdown(card))
```

### 2.3 `/scidata-audit card` 命令

- `/scidata-audit` 或 `/scidata-audit snapshot`：既有 JSON 快照信封，供数据面板适配器合并。
- `/scidata-audit text`：既有紧凑文本摘要。
- `/scidata-audit card`：返回 `scidata-audit-card/v1` JSON 文本，供其他命令/插件直接解析。

## 3. `scidata-audit-card/v1` 字段

```jsonc
{
  "schema": "scidata-audit-card/v1",
  "readonly": true,
  "available": true,
  "checkedAt": "2027-01-02T00:00:00.000Z",
  "title": "SciData 只读审计",
  "subtitle": "只读快照 · 不修改原始数据",
  "badges": [{ "key": "overall", "label": "门禁", "value": "PASS" }],
  "metrics": [{ "key": "rowsOut", "label": "保留行数", "value": 30 }],
  "sections": {
    "source": { "name": "sample_raw.csv", "sha256": "…", "bytes": 1234 },
    "gates": { "schema": "OK", "quality": "OK", "drift": "OK", "overall": "PASS" },
    "cleaning": {
      "rowsIn": 30, "rowsOut": 30, "rowsDropped": 0,
      "missingCells": 1, "missingRate": 0.033333, "retainedRatio": 1,
      "filled": 1, "clipped": 1, "fillStrategy": "median", "outlierMethod": "iqr"
    },
    "drift": { "checked": 4, "passed": 4, "warned": 0, "failed": 0, "maxPsi": 0 },
    "evidence": { "fingerprint": "sha256:…", "inputSha256": "…", "contractSha256": "…" },
    "versions": { "tool": "scidata-pipeline", "pythonCore": "1.1.0", "plugin": "0.3.40" },
    "runtime": { "python": "3.12.x", "pandas": "2.3.x", "platform": "…" }
  },
  "markdown": "### SciData 只读审计\n…",
  "snapshot": { }
}
```

约定：

- `readonly` 恒为 `true`；`sections.versions.pythonCore` 如实取快照 `version`（旧审计产物会显示其真实旧版本），缺失时才退回插件声明的 `PYTHON_CORE_VERSION`，不伪造版本。
- 无审计产物时 `available: false`，门禁与版本字段使用 `UNKNOWN`/默认值，不编造指标；`snapshot` 保留原始输入快照，卡片构建不修改它。
- `markdown` 由纯函数 `formatAuditCardMarkdown(card)` 生成，可直接嵌入报告。

## 4. 边界与不变项

- `src/scidata/audit-card.ts` 只依赖 `src/version.ts`，不导入 DSH/DOM/UI/服务端/媒体/清洗管理器；`src/scidata/ecosystem.ts` 只依赖 `scidata/` 内部模块与 `version.ts`。
- 不新增工具注册（仍为 4 个工具与既有命令）；不改动 `/api/cleaning/*`、`/api/media*`、`/media/*` 路由、媒体清单、视频层与面板 UI。
- 只读审计、确认后才清洗、原始文件只读、36 行 `raw.csv`、派生删除、基线一步复验、复制/导出、滚动记忆、图表无缩放/底拖线、Star/反馈按钮与 Python 核心 1.1.0 兼容行为均保持不变。
