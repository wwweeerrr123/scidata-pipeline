# 清洗口径的数学定义

这一页写清楚"代码到底算了什么"，方便在论文或报告的方法章节里准确复述，也方便复核时对着公式检查。

## 1. 数值化

对每个目标列 $x$，用 `pandas.to_numeric(errors="coerce")` 转换：无法解析的值变成 `NaN`，
不抛异常、不中断流程。转换失败的数量会在 schema 校验里作为 warning 报出来。

## 2. 缺失填充

设某列观测值为 $x_1,\dots,x_n$，缺失位置集合为 $M$。

| 策略 | 填充值 | 说明 |
| --- | --- | --- |
| `median` | $\tilde{x}$（非空值中位数） | 小样本对离群点稳健，默认 |
| `mean` | $\bar{x}$（非空值均值） | 分布近似对称时更有效 |
| `ffill` | 该行之前最近一个非空观测 | 依赖行顺序 = 时间顺序 |
| `bfill` | 该行之后最近一个非空观测 | 同上，方向相反 |
| `constant` | `fill_value`（默认 0） | "0 表示未采集"的口径 |

`ffill` / `bfill` 在序列首尾仍可能留空（开头就没有前值），此时回退到 $\tilde{x}$，保证不留 `NaN`。
填充个数按列记入 `cleaning.filled.<col>`。

## 3. 异常值截断

所有策略都是**截断（clip）而不是删除**，样本数不变，因此 `rows_in == rows_out`。

### IQR（默认）

$$
Q_1 = P_{25},\quad Q_3 = P_{75},\quad \mathrm{IQR} = Q_3 - Q_1
$$

$$
[\ell, u] = [\,Q_1 - k\cdot\mathrm{IQR},\; Q_3 + k\cdot\mathrm{IQR}\,],\qquad k=\texttt{iqr\_k}=1.5
$$

### MAD

$$
M = \mathrm{median}(x),\quad \mathrm{MAD} = \mathrm{median}(|x_i - M|)
$$

$$
[\ell, u] = [\,M - k\cdot 1.4826\cdot\mathrm{MAD},\; M + k\cdot 1.4826\cdot\mathrm{MAD}\,],\qquad k=\texttt{mad\_k}=3.0
$$

$1.4826 \approx 1/\Phi^{-1}(0.75)$ 是正态下 MAD 到标准差的换算系数，乘上后 `mad_k` 的量纲接近"几倍标准差"。

退化处理：若 $\mathrm{MAD}=0$（超过半数样本相同），区间会退化成一条线把正常样本一起截掉，
此时自动回退到 IQR 区间，行为在 `mad_bounds()` 的 docstring 与测试里都有记录。

### z-score

$$
[\ell, u] = [\,\bar{x} - k s,\; \bar{x} + k s\,],\qquad s=\text{样本标准差（ddof=1）},\ k=\texttt{zscore\_k}=3.0
$$

**注意它的崩溃点**：单个极端值会把 $\bar{x}$ 和 $s$ 同时抬高，极端值反而落在区间内不被截断。
6 个样本里塞一个 9999 时，$\bar{x}\approx1748$、$s\approx4040$，区间约 $[-10370, 13866]$，9999 安然无恙。
这不是 bug，是 z-score 的已知性质，测试 `test_zscore_is_not_robust_to_single_outlier` 把它钉住了。
需要抗离群点时用 `mad` 或 `percentile`。

### 分位数（percentile）

$$
[\ell, u] = [\,P_{p_{low}},\; P_{p_{high}}\,],\qquad (p_{low}, p_{high}) = \texttt{percentile} = (1, 99)
$$

两侧都截。6 个样本时 $P_1$、$P_{99}$ 会贴近极值，因此小样本下这个策略偏"松"。

### 策略链（outlier_chain）

给定策略集合 $S$，最终区间取**交集**：

$$
\ell = \max_{s\in S}\ell_s,\qquad u = \min_{s\in S}u_s
$$

每个策略都在同一份（填充后的）原始序列上计算，所以结果与列出顺序无关
（`test_chain_result_independent_of_order` 用两次不同顺序的结果做 `assert_frame_equal`）。
v0.3 的实现是"依次截断"，边界会随之漂移，v1.0 改成交集语义并在报告里记 `methods` 列表。

## 4. 截断后的汇总

对截断后的列计算：样本数 $n$、均值、样本标准差（`ddof=1`，$n=1$ 时兜底为 0）、
最小/最大值、耗时列的均值与中位数。分块模式下均值/标准差用在线公式
（$\sum x$、$\sum x^2$、$n$）还原，不需要二次遍历。

## 5. 报告里能查到什么

| 字段 | 对应上面的量 |
| --- | --- |
| `cleaning.filled.<col>` | $\lvert M\rvert$ |
| `cleaning.clip.<col>.low` / `high` | $\ell$、$u$ |
| `cleaning.clip.<col>.clipped` | $\#\{i: x_i<\ell \ \text{or}\ x_i>u\}$（截断前统计） |
| `cleaning.clip.<col>.method` / `methods` | 生效策略（链式时为 `chain`） |
| `cleaning.clip.<col>.bounds_scope` | `column`（按列算）/ `provided`（外部给定，分块模式复用全局边界） |
