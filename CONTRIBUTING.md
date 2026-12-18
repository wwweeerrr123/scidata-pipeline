# 贡献指南

感谢你愿意花时间。这个项目很小，所以流程也尽量短：**能跑通、有测试、说清楚为什么**。

## 环境准备

```bash
git clone https://github.com/wwweeerrr123/scidata-pipeline.git
cd scidata-pipeline
python -m venv .venv
# Windows: .venv\Scripts\activate    macOS/Linux: source .venv/bin/activate
pip install -e ".[dev]"
pre-commit install            # 可选，但推荐
```

## 提交前必须过的检查

```bash
python -m unittest discover -s tests -v   # 必须全绿
ruff check .                              # 必须 0 issue
mypy src                                  # 必须 0 error
python src/run_batch.py --config configs/demo.yaml
# 输出必须仍是：填充缺失 1 个, 截断异常 1 个, 样本数 30
```

CI 会在 Ubuntu 24.04 / Windows / macOS × Python 3.9–3.13 上把这些再跑一遍，另外还会 `python -m build`。

## 代码约定

- 目标 Python 3.9+，可以用 `from __future__ import annotations` 写新式注解，但别用 3.10+ 的运行时特性
- 公开 API 只放在 `scidata_pipeline/__init__.py` 的 `__all__` 里；内部模块可以改
- 新增清洗/异常策略请走 `registry`，不要往 `clip_outliers` 里塞 if-else
- 任何"数字"（打印、文档、README 表格）都必须是真跑出来的，不能估
- 错误信息用中文短句 + 建议，不打堆栈到用户面前

## 新增一个策略的最小步骤

1. 在 `cleaning.py` 或新模块写实现
2. 用 `@register_outlier("名字")` / `@register_fill("名字")` 注册
3. 在 `tests/test_v1.py` 加用例（含边界：单样本、全缺失、常量列）
4. 在 `docs/cleaning-math.md` 补公式
5. 在 `CHANGELOG.md` 的 Unreleased 下加一行

## 提交信息

用 [Conventional Commits](https://www.conventionalcommits.org/zh-hans/)：

```
feat: 增加 t-digest 近似分位数
fix: 分块模式在空块上崩溃
docs: 补充 MAD 退化情况的说明
test: 覆盖全缺失列的填充
chore: 升级 pandas 下限
```

## 分支与 PR

- 从 `main` 切 `feat/xxx` 或 `fix/xxx`
- PR 描述里写：**改了什么 / 为什么 / 怎么验证**，贴关键输出
- 一个 PR 只做一件事，方便回滚
- 合并方式用 squash 或 merge 都行，但**不要 force push 到 main，不要改写已发布的 tag**

## 报告问题

用 [issue 模板](.github/ISSUE_TEMPLATE) 提，附上：版本（`scidata version`）、配置片段（脱敏）、
报错原文、最小复现数据（能脱敏就脱敏，别贴真实实验数据）。

安全问题请**不要**开公开 issue，走 [SECURITY.md](SECURITY.md)。

## 行为准则

参与本项目即表示同意遵守 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。
