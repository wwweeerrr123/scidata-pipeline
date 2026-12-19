# v1.0.2 — 安全与质量收尾

**发布日期**：2026-12-19 · [对比 1.0.1…1.0.2](https://github.com/wwweeerrr123/scidata-pipeline/compare/v1.0.1...v1.0.2)

一个"什么都不改变、但让一切更可信"的补丁版本：清洗与统计口径一行没动，改的是代码结构、
质量门禁和仓库安全配置。

## 适合谁

- 已经用 v1.0.0 / v1.0.1 跑过实验，想要一个"产物数字完全一样、但审计面更干净"的版本
- 需要向导师/评审解释"这个工具的代码质量怎么保证"的人：现在有覆盖率硬门禁和 0 告警可指
- 打算二次开发或提 PR 的人：循环导入拆开后，改 `cleaning` 不会再牵动 `registry`

## 有什么变化

### 代码结构

- 新增 `scidata_pipeline/constants.py`（零依赖），把 `MAD_TO_SIGMA`、`SCALAR_FILLS`、
  `POSITIONAL_FILLS`、`BUILTIN_FILLS` 从 `cleaning` 中下沉，断开 `cleaning` ↔ `registry` 的双向依赖
- `cleaning` 通过 `__all__` 显式再导出这些常量，`from scidata_pipeline.cleaning import POSITIONAL_FILLS`
  和 `from clean import POSITIONAL_FILLS` 两种老写法都不变
- **开放 CodeQL 告警 3 → 0**（包含测试文件的重复导入）

### 质量门禁

- 覆盖率下限 85% 写进 `pyproject.toml` 与 CI（当前 91%），跌破即失败
- 新增 `.gitattributes`：统一 `eol=lf`、图片与压缩包标 binary，Windows 检出不再产生整文件 diff
- CI 增加 `permissions: contents: read`，把工作流令牌收窄到只读

### 仓库安全配置（GitHub 侧）

- 开启 Private vulnerability reporting（可私密报告漏洞）
- 开启 Malware alerts（依赖投毒告警）
- 开启合并后自动删除 head 分支

## 怎么装

```bash
git clone https://github.com/wwweeerrr123/scidata-pipeline.git
cd scidata-pipeline
pip install -e ".[dev]"
scidata demo        # 填充缺失 1 个，截断异常 1 个，样本数 30
```

仍未发布到 PyPI——`pip install scidata-pipeline` 会命中同名第三方包，请用上面的方式或
`pip install "scidata-pipeline @ git+https://github.com/wwweeerrr123/scidata-pipeline.git@v1.0.2"`。

## 验证

| 项 | 结果 |
| --- | --- |
| 单元测试 | 74 passed（3 OS × Python 3.9–3.13 矩阵） |
| 覆盖率 | 91%（980 statements / 90 missed），门禁 85% |
| ruff / mypy | 0 issue / 18 文件 0 error |
| CodeQL / Dependabot / 密钥扫描 | 0 / 0 / 0 告警 |
| 构建 | sdist + wheel，装进干净环境跑 `scidata demo` 通过 |

## 兼容性

- 配置文件格式不变，`summary.json` / `manifest.json` 字段不变（只有 `version` 变成 `1.0.2`）
- CLI 七个命令不变，旧入口 `python src/run_batch.py --config ...` 不变
- 依赖下限不变：`pandas>=2.0,<3.0`、`numpy>=1.23,<3.0`、`PyYAML>=6.0,<7.0`

## 没有做什么

- 没有改任何清洗算法、统计口径或产物结构
- 没有引入新依赖
- 没有刷星、互赞或任何形式的流量操作；仓库的 star 只来自真实用户