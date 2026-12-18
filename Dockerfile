# 轻量运行环境：只装运行时依赖，不带 dev 工具
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

# 先只拷打包元数据，让依赖层可缓存
COPY pyproject.toml README.md LICENSE ./
COPY src ./src

RUN python -m pip install --upgrade pip && python -m pip install .

# 以非 root 用户运行
RUN useradd --create-home --uid 10001 scidata
USER scidata
WORKDIR /home/scidata

ENTRYPOINT ["scidata"]
CMD ["version"]
