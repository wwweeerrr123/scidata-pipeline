# v1.0.1 — 展示面与可发现性收尾

**发布日期**：2026-12-18 · [对比 1.0.0…1.0.1](https://github.com/wwweeerrr123/scidata-pipeline/compare/v1.0.0...v1.0.1)

这是一个**文档与展示层**的补丁版本：清洗、统计、分块、manifest 的逻辑一行没改，
1.0.0 的配置文件和产物完全兼容，升级只需换版本号。

## 适合谁升级

- **已经在用 1.0.0**：可以不动，功能没变；升级只是为了拿新的对比说明与 FAQ。
- **第一次看到这个项目**：直接看 [README 首屏](https://github.com/wwweeerrr123/scidata-pipeline#readme)
  或 [文档站首页](https://wwweeerrr123.github.io/scidata-pipeline/)，四个问题（解决什么、给谁用、怎么跑、有什么效果）
  在 5 秒内能看完。
- **在评估"要不要自己写脚本"**：看新增的 [对比说明](https://wwweeerrr123.github.io/scidata-pipeline/comparison/)，
  里面写了本工具不该用的场景。

## 有什么变化

1. **README 重写首屏**：4 行表格 + "为什么用它而不是直接写 pandas"对照表 + 30 秒体验（含生成示例数据的命令）
   + 真实终端输出（含 `[info] 质量规则全部通过` 这一行）+ 适用/不适用表，中英双语。
2. **文档站首页重构**：快速开始、最小可用配置、方法说明（口径摘要）、FAQ 精选、对比说明入口。
3. **新增对比页 `docs/comparison.md`**：与 pandas 脚本、数据质量断言框架、数据剖析工具、
   版本/编排工具、GUI 清洗工具逐项说明边界，明确写"50 行以内的一次性分析用 pandas 更省事"。
4. **徽章补全**：CI、CodeQL、Release、License、Python 版本、Docs、Coverage（91% 为本机
   `coverage report` 实测，CI 每轮跑同一条命令）。
5. **FAQ +3 条**：与 pandas 脚本的取舍、能处理多大数据量、Windows 控制台与 GBK 编码怎么办。
6. **修掉两处过期信息**：README 的测试数 71 → **74**（实测），真实输出块补上漏掉的一行。

## 安装 / 升级

```bash
git clone https://github.com/wwweeerrr123/scidata-pipeline.git && cd scidata-pipeline
python -m venv .venv && .venv\Scripts\activate      # macOS/Linux: source .venv/bin/activate
pip install -e ".[dev]"
scidata demo                                        # 期望：填充缺失 1 个, 截断异常 1 个, 样本数 30
```

> 仍然**没有发布到 PyPI**：`pip install scidata-pipeline` 装不到本项目，请用 `pip install -e .`
> 或 `pip install "scidata-pipeline @ git+https://github.com/wwweeerrr123/scidata-pipeline"`。

## 质量状态（均为本地实测，非估算）

| 项目 | 结果 |
| --- | --- |
| 单元测试 | 74 passed（`unittest` / `pytest` 同源） |
| 静态检查 | `ruff check .` 0 issue |
| 类型检查 | `mypy src` 17 个文件 0 error |
| 覆盖率 | 91%（`coverage report`，976 statements / 90 missed） |
| 构建 | `python -m build` 产出 sdist + wheel |
| CI | Ubuntu 24.04 / Windows / macOS × Python 3.9–3.13，17 个 job 全绿；另有 CodeQL、Dependabot、pre-commit |

## 没有做的事

- 没有刷 star、没有买 star、没有互 star；仓库的 star 只来自真实用户，当前为 0。
- 没有发布 PyPI、没有申请 DOI、没有伪造任何指标或用户数据。
- 没有改写 git 历史，没有 force push；所有改动都经过分支 → PR → 必需检查 → 合并。

## 下一步

见 [ROADMAP.md](https://github.com/wwweeerrr123/scidata-pipeline/blob/main/ROADMAP.md)：
常数内存分块（t-digest）、CSV 编码自动探测、`scidata diff`。
想参与的话，[GOOD_FIRST_ISSUES.md](https://github.com/wwweeerrr123/scidata-pipeline/blob/main/.github/GOOD_FIRST_ISSUES.md)
里有 9 个范围明确的小任务。