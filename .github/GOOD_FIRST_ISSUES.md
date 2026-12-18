# 适合第一次贡献的任务

这些任务范围小、验证方式明确，不需要先读懂整个项目。挑一个开 issue 说"我要做这个"，
避免两个人撞车。

## 文档类（不需要改代码）

1. **补一个真实失败案例**：找一个你遇到的坑（编码、列名、空表），写成 `examples/failing_case/` 下的
   最小复现 + 一段说明
2. **给 `docs/faq.md` 加一条**：你曾经困惑过的问题，答案你已经查清了
3. **英文润色**：README 的 English 段落与 `docs/*.md` 的术语一致性

## 测试类（改 `tests/`，不动实现）

4. **补空表用例**：`value_columns` 存在但 0 行的 CSV，确认给出的是人话报错而不是除零
5. **补全缺失列用例**：整列全空时 `median` 填充应回退到什么？现在有实现，测试可以更细
6. **补 CLI 退出码矩阵**：`validate` / `clean` / `report` 在各类坏输入下的退出码是否都为 1

## 小功能类

7. **`scidata summarize --format csv`**：把 summary 打成一行 CSV，方便粘进表格
8. **`--quiet` 全局开关**：目前只有库层有 `quiet`，CLI 没有
9. **报告里加一列"被截断的行号"**：现在只有计数，定位具体行还得自己比对

## 提交前

```bash
python -m unittest discover -s tests -v
ruff check .
mypy src
```

细节见 [CONTRIBUTING.md](../CONTRIBUTING.md)。
