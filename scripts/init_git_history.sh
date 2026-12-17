#!/usr/bin/env bash
# 用法：在项目根目录执行  bash scripts/init_git_history.sh
# 作用：初始化仓库，并按"骨架 -> 功能 -> 文档"的顺序提交 4 次，方便展示开发过程。
# 需要：已安装 git，且当前目录是 scidata-pipeline 项目根目录（脚本会自动切到根目录）。

set -e
cd "$(dirname "$0")/.."

# 1. 初始化仓库（默认分支 main；老版本 git 不支持 -b 时用 git checkout -b main）
git init -b main

# 2. 首次提交前确认身份（已有全局配置可跳过这两行）
# git config user.name  "你的名字"
# git config user.email "你的邮箱"

# 3. 第一次：项目骨架 + 清洗模块
git add .gitignore README.md requirements.txt configs/demo.yaml src/clean.py
git commit -m "init: add data cleaning and batch summary pipeline"

# 4. 第二次：补齐指标统计与批量执行入口，加入示例数据
git add src/metrics.py src/run_batch.py examples/sample_raw.csv
git commit -m "feat: handle missing values and outlier clipping"

# 5. 第三次：数据字典与复现说明
git add docs/data_dictionary.md scripts/init_git_history.sh
git commit -m "docs: add data dictionary and reproduction steps"

# 6. 第四次：把剩余文件纳入版本控制（生成产物已在 .gitignore 中排除）
git add -A
git commit -m "chore: ignore generated outputs and local env files" || true

# 7. 查看提交历史
git log --oneline --decorate

# 8. 关联远端并推送（把地址替换成你自己的仓库）
# git remote add origin https://gitee.com/<你的账号>/scidata-pipeline.git
# git push -u origin main