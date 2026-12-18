# 获取帮助

先看这三处，多数问题在里面已经有答案：

1. [docs/troubleshooting.md](docs/troubleshooting.md) —— 按报错原文查
2. [docs/faq.md](docs/faq.md) —— 口径、局限、为什么不这么做
3. [docs/configuration.md](docs/configuration.md) —— 配置字段是不是写错了

## 还是不行

开一个 [issue](https://github.com/wwweeerrr123/scidata-pipeline/issues/new/choose)，附上：

```bash
scidata version
python -c "import pandas, numpy, sys; print(sys.version, pandas.__version__, numpy.__version__)"
```

以及：配置片段（脱敏）、报错原文（整段复制，不要截图里的省略号）、能复现的最小 CSV（造一份假的）。

## 响应预期

这是个人维护的项目，**不承诺 SLA**。通常一周内会看，复杂问题可能更久。
如果你能顺手提一个 PR，那是最快的路径。

## 不适合提 issue 的

- "帮我清洗我的数据" —— 请先按文档跑通 demo，再看具体报错
- 功能请求请用 feature 模板，别混在 bug 里
- 安全问题走 [SECURITY.md](SECURITY.md)
