# 安装

## 环境要求

- Python 3.9 – 3.13
- 运行时依赖：`pandas>=2.0,<3.0`、`numpy>=1.23,<3.0`、`PyYAML>=6.0,<7.0`

## 三种装法

### 1. 开发模式（推荐本地改代码）

```bash
pip install -e ".[dev]"
```

`-e` 让 `src/` 的改动立刻生效，`[dev]` 装上 ruff / mypy / coverage / build / pytest。

### 2. 从本地构建的 wheel 装

```bash
python -m build                       # 产出 dist/scidata_pipeline-1.0.3-py3-none-any.whl
pip install dist/scidata_pipeline-1.0.3-py3-none-any.whl
scidata version
```

### 3. 只装运行时依赖（不装包，直接跑脚本）

```bash
pip install -r requirements.txt
python src/run_batch.py --config configs/demo.yaml
```

老入口不要求包被安装：`src/run_batch.py` 会把自身目录放进 `sys.path`，再通过薄壳导入包。

## 可选 extras

| extra | 装什么 | 什么时候要 |
| --- | --- | --- |
| `dev` | ruff, mypy, coverage, build, pytest | 本地开发 / 贡献 |
| `docs` | mkdocs, mkdocs-material | 本地 `mkdocs serve` |
| `parquet` | pyarrow | 读写 `.parquet` |

## 不发布 PyPI 的说明

v1.0.0 只准备打包元数据与构建验证，**没有**上传 PyPI。需要时按下述流程自行发布：

```bash
python -m build
python -m twine check dist/*
python -m twine upload dist/*
```

发布属于外部权限动作，本项目不做代发。
