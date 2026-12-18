## 改了什么

<!-- 一两句话。如果是修 bug，先说清"什么情况下会错" -->

## 为什么

<!-- 关联 issue：Closes #123 -->

## 怎么验证

<!-- 贴关键命令与输出，别只写"本地测过" -->

```bash
python -m unittest discover -s tests -v
ruff check .
mypy src
python src/run_batch.py --config configs/demo.yaml
```

## 检查清单

- [ ] 测试全绿（新功能有对应用例，含边界）
- [ ] `ruff check .` 与 `mypy src` 无新增问题
- [ ] demo 输出仍是「填充缺失 1 个, 截断异常 1 个, 样本数 30」
- [ ] 改了行为就同步了 `CHANGELOG.md`（和 `docs/` 的相关页）
- [ ] 没有提交 `.venv` / `__pycache__` / `cleaned.csv` / `summary.json` / 任何密钥
- [ ] 没有改写已发布 tag、没有 force push
