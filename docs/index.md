# SciData-Pipeline 文档

面向科研仿真 / 实验日志的清洗与批量评测工具链，版本 1.0.0。

## 从这里开始

| 我想…… | 看这篇 |
| --- | --- |
| 五分钟跑通一遍 | [快速开始](quickstart.md) |
| 装到自己的环境里 | [安装](install.md) |
| 知道配置每个字段啥意思 | [配置参考](configuration.md) |
| 确认清洗口径的数学定义 | [清洗口径](cleaning-math.md) |
| 在代码里调用而不是命令行 | [API](api.md) |
| 查某个子命令参数 | [CLI 参考](cli.md) |
| 理解模块怎么分层 | [架构](architecture.md) |
| 让结果可被复查 | [复现实验](reproducibility.md) |
| 处理大文件 / 关心内存 | [性能与分块](performance.md) |
| 从 v0.3 升上来 | [迁移指南](migration.md) |
| 报错了不知道咋办 | [故障排查](troubleshooting.md) |
| 字段含义、示例数据里埋了什么 | [数据字典](data_dictionary.md) |
| 常见疑问 | [FAQ](faq.md) |

## 一分钟示例

```bash
pip install -e ".[dev]"
scidata demo
```

输出四行进度 + 一份 `summary.json`，其中 `samples=30`、`cleaning.filled.value=1`、
`cleaning.clip.value.clipped=1`。这三个数字是本项目的验收点，CI 每个平台都会断言。
