# 安全策略

## 支持范围

| 版本 | 是否接收安全修复 |
| --- | --- |
| 1.0.x | ✅ |
| 0.3.x 及更早 | ❌（请先升级） |

## 报告漏洞

**不要**开公开 issue。请通过 GitHub 的
[Private vulnerability reporting](https://github.com/wwweeerrr123/scidata-pipeline/security/advisories/new)
提交，或在 issue 里只写"需要一个私有渠道"并留下联系方式。

请在报告里包含：

- 受影响版本（`scidata version` 的输出）
- 复现步骤与最小输入（**不要附真实实验数据**，造一份等价的假数据即可）
- 影响判断（读到不该读的文件？执行了不该执行的代码？）

## 本项目可能关心的风险面

- **路径处理**：配置里的 `input` / `output_*` 会被直接当路径用，没有沙箱。
  不要对不可信配置直接跑 `scidata`。
- **插件加载**：`plugins:` 会 `import` 配置里写的模块名，等价于执行代码。
  只在你信任的配置上使用插件。
- **HTML 报告**：渲染时对字段做了 `html.escape`（有测试），但如果你的数据列名本身含 HTML，
  请注意报告仍会显示该列名。
- **依赖**：pandas / numpy / PyYAML 的漏洞由 Dependabot 监控，见 `.github/dependabot.yml`。

## 不会做的事

- 不收集任何遥测，不发网络请求（除你自己显式调用的命令）
- manifest 里的 `runtime` 只记录版本与平台，不记录主机名、用户名、路径以外的信息
