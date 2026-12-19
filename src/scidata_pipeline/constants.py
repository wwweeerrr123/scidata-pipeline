"""共享常量：只放"被多处引用、且不依赖任何模块"的字面量。

存在的理由：`cleaning` 需要向 `registry` 说明哪些填充方法是"位置类"（ffill/bfill），
而 `registry` 又要向 CLI 汇总全部可选方法。若两边互相 import 就会形成循环依赖
（CodeQL 的 `py/cyclic-import` 会报出来）。把这些名字下沉到无依赖的常量模块，
两个方向都只依赖 `constants`，环就断了。
"""

from __future__ import annotations

# 正态分布下 MAD 到标准差的换算系数，让 k 的含义与"几倍标准差"接近
MAD_TO_SIGMA = 1.4826

# 用整列统计量填充的方法：注册表里注册的是"给整列算一个标量"的纯函数
SCALAR_FILLS = ("median", "mean")

# 沿行顺序搬运的方法：不产出标量，走 pandas 的 ffill/bfill
POSITIONAL_FILLS = ("ffill", "bfill")

# 全部内置填充方法名（常量值，不含插件注册的方法）
BUILTIN_FILLS = SCALAR_FILLS + POSITIONAL_FILLS + ("constant",)