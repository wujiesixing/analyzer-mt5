# MT5 Analyzer · MT5 交易分析

[English](README.md)

在浏览器分析 MetaTrader 5 的交易历史。可以导入 Excel 或 HTML 报告，也可以用 Trade Bridge 从本机 MT5 读取账户。网站采用 Vue、TypeScript、Vite、ECharts 和 SheetJS。交易历史、账户设置和策略规则保存在当前浏览器的 IndexedDB。

## 连接本机 MT5

1. 打开网页的「本机 MT5」，下载对应系统的桥接。
2. 打开 Trade Bridge，选择已安装的 `terminal64.exe`，检查 **Allowed website address**。首次使用点击 **Start bridge**。之后会使用已保存的终端和网页地址。
3. 将配对码填到网页的「本机 MT5」。浏览器询问时允许访问本机网络。可直接点「读取当前登录账户」，也可先「获取终端账户」，选一个账户再点「登录并读取」。终端需要密码时，输入该账户的投资者密码。
4. 用侧栏切换已导入或读取过的分析账户。需要切换 MT5 终端的登录账户时，从「本机 MT5」选择并登录。

| 平台 | 启动桌面桥接 |
| --- | --- |
| Windows x64 | 双击最新的 `TradeBridge-Windows-x64-<版本>.exe`，程序已包含 Python 和桥接依赖。 |
| macOS | 解压 Wine 试用包并打开 `TradeBridge.command`。使用 MT5 已有的 Wine 程序和前缀。 |
| Linux | 解压 Wine 试用包，在桌面运行 `TradeBridge.desktop`，或把 `TradeBridge.sh` 作为程序运行。使用与 MT5 相同的 Wine 前缀。 |

自定义 Wine 安装可用 `WINEPREFIX` 和 `TRADE_BRIDGE_WINE` 指定前缀和 Wine 程序。macOS 和 Linux 版本为试用包。桌面桥接与命令行脚本均为英文。Windows 需要 x64。 [MT5 macOS 安装说明](https://www.metatrader5.com/en/terminal/help/start_advanced/install_mac) · [MT5 Linux 安装说明](https://www.metatrader5.com/en/terminal/help/start_advanced/install_linux) · [MetaTrader5 Python 发布文件](https://pypi.org/project/metatrader5/#files)

| 构建环境 | 默认网页地址 |
| --- | --- |
| 开发 | [http://127.0.0.1:5173/](http://127.0.0.1:5173/) |
| 正式 | [https://wujiesixing.github.io/analyzer-mt5/](https://wujiesixing.github.io/analyzer-mt5/) |

桥接启动时会尝试连接已选的 MT5，终端没运行时会尝试开启。等终端登录且连上服务器后，可以从网页读取账户。如果 MT5 启动较慢，等连接完成后在网页重试。 [MT5 Python 连接接口](https://www.mql5.com/en/docs/python_metatrader5/mt5initialize_py)

**Start at sign-in** 和 **Minimize to system tray** 默认勾选。首次成功启动桥接时会保存设置，并为当前桌面用户登记开机登录后启动。开机登录后启动的桥接在托盘就绪后隐藏窗口。托盘菜单中的 **Open Trade Bridge** 可恢复窗口，**Exit** 可退出桥接。移动可执行文件或启动器后，从新位置打开一次即可更新启动路径。

**Check for updates at startup** 默认勾选。桌面程序会在后台读取 GitHub Pages 上已发布的版本。发现新版时，点击 **Download update** 可下载对应系统的程序包。先退出正在运行的桥接，再替换并打开新版，即可沿用现有设置并更新开机启动路径。

「获取终端账户」会尝试读取 MT5 导航器，再与浏览器已知的账户合并。如果没找到预期账号，在 MT5 展开「导航器 → 账户」后重试。「手动输入其他账户」会展开账号、服务器和投资者密码输入框。

桥接只监听 `127.0.0.1:8765`，检查网页来源和配对码。每次启动会生成新配对码。网页在当前标签页保留配对码，密码提交后清空。通过桥接读取的数据和手动导入的文件都留在本机。

### 刷新已连接的账户

点击「刷新 MT5 数据」会更新页面中当前分析账户。MT5 此时需要登录到相同券商服务器和账号。刷新保留策略规则，现有筛选会应用到更新后的历史。刷新出错时仍可查看上次保存的数据。

成功读取后，可勾选「每分钟自动刷新」。默认关闭，网页会记住选择。当前标签页可见且分析账户已连接时才自动刷新。出错时会暂停，例如在 MT5 里切换了账号。手动刷新成功，或从「本机 MT5」重新读取后，可以恢复自动刷新。

### 运行命令行脚本

用 64 位 Windows Python 运行下载的脚本，把终端路径换成自己的安装位置。可用 `--origin` 指定其他网页地址。

```powershell
python -m pip install MetaTrader5==5.0.6231
python .\trade_bridge.py --terminal "C:\Program Files\MetaTrader 5\terminal64.exe"
```

## 导入报告与分析

- 支持 MT5 历史报告及策略测试报告 `ReportTester`，格式包括 `.xlsx`、`.xls`、`.csv`、`.html` 和 `.htm`。兼容中英文表头和 MT5 导出的 UTF-16 HTML，保留报告原有时间。
- 历史报告以已平仓持仓为统计来源，成交和订单用于补充开仓备注、余额变化与资金调整。只有成交时按开平仓成交还原持仓并合并部分平仓。缺少开仓记录的平仓成交仍计入盈亏，持仓方向由平仓方向反推，无法确认的开仓信息和反手成交的平仓手数留空。
- 其他表格可用导入窗口里的模板整理。必需列为时间或开平仓时间、品种、方向和利润。订单、手数、各项费用、Magic、备注和价格为可选列。
- 重复导入同一券商服务器和账号会更新历史并保留策略规则。未识别到服务器或账号的报告独立存放。
- 可查看账户总览、交易明细、资金明细、绩效图表、月度盈亏、品种分布和净盈亏相关性。支持日期、品种、策略、方向和星期筛选，按开仓备注前缀归类策略。
- 可导出筛选后的 Excel，打印或保存 PDF。「设置与备份」支持当前账户的备份、恢复、保存规则管理和交易历史清理，也可恢复旧版本的备份。

只读取第一个可识别的工作表。历史持仓号与开仓订单关联，用于获取策略备注。止损和止盈的平仓备注不参与策略匹配。原报告未提供 Magic 时保留为空。

### 统计口径

- 净盈亏为利润加上带符号的手续费、库存费和费用。盈利因子为盈利交易净额之和除以亏损交易净额绝对值。最大回撤和恢复因子基于已平仓盈亏累计曲线，剔除出入金和持仓浮动盈亏。
- 账户余额曲线来自报告账本，或根据桥接成交和当前余额反推结算余额。信用单列。时间加权收益保留所选区间前的余额，剔除外部出入金后连乘各期收益。利息、手续费等计入余额变动。余额曲线与含浮动盈亏的净值快照分开显示。复合月均按覆盖的日历月份计算。
- 夏普优先使用余额账本中剔除出入金影响后的日收益率。按策略等条件筛选或缺少账本时，每日已平仓净盈亏除以交易曲线上该日的期初余额。样本内的空闲工作日按零收益计入，采用总体标准差、零无风险利率和 √252 年化。无法定义时显示破折号。
- 相关性矩阵默认 **Spearman、按日、至少 30 个共同交易日**。按报告平仓日期汇总净盈亏，可选按日、自然周（周一至周日）或自然月。每对分组只配对双方都发生过平仓交易的周期，有交易且净盈亏合计为零的周期也计入。悬停查看各格的配对样本数。样本不足或任一组净盈亏无波动时显示破折号。
- Spearman 在配对后的周期内分别对各组的净盈亏排名，并列取平均名次。Pearson 衡量两组净盈亏合计金额之间的线性关系。 [NIST 的 Spearman 定义](https://www.itl.nist.gov/div898/software/dataplot/refman2/ch2/rankcorr.pdf) · [R 的成对排名说明](https://stat.ethz.ch/R-manual/R-devel/library/stats/html/cor.html) · [SciPy 的 Pearson 定义](https://docs.scipy.org/doc/scipy/reference/generated/scipy.stats.pearsonr.html)
- **盈亏方向一致率**是在双方净盈亏均非零的共同周期里，同盈或同亏的比例。一盈一亏也计入分母。两个分组经常同时盈利或经常同时亏损时，一致率可能很高。Spearman 和 Pearson 使用共同周期内完整的净盈亏金额。
- 最少共同周期可选 **12、30、60、120**。12 档用于探索，可覆盖拥有一年共同月度记录的情形。30 档兼顾历史长度和样本波动，60 和 120 档适用于要求更长重叠历史时。以独立的二元正态样本、观测 Pearson 系数为零为例，这四档对应的 95% Fisher 近似区间半宽约为 0.57、0.36、0.25、0.18。档位控制何时显示历史估计，估计的不确定性还受样本的序列相关性等因素影响。 [Bonett 和 Wright 的样本量研究](https://www.cambridge.org/core/journals/psychometrika/article/abs/sample-size-requirements-for-estimating-pearson-kendall-and-spearman-correlations/840CA9F25E521DBD1C389D48638CE2F1) · [宾州州立大学的 Fisher 区间推导](https://online.stat.psu.edu/stat505/Lesson05)

- **开仓重合度**使用已导入的平仓和未平仓持仓的开仓时刻，按报告时钟划分固定窗口。可选 1、5、15 分钟、1 小时或 1 个自然日，默认 5 分钟。每对分组只比较双方已知开仓日期范围的交集，每组每窗最多计一次。两组各自达到活跃窗口门槛后，用匹配窗口数除以至少一组开仓的窗口数。默认每组 30 个窗口，也可选 12、60、120。 [Jaccard 相似度](https://docs.scipy.org/doc/scipy/reference/generated/scipy.spatial.distance.jaccard.html) · [MQL5 周期定义](https://www.mql5.com/en/docs/constants/chartconstants/enum_timeframes)
- 开仓重合度里的 **计入反向持仓** 默认开启，双方在同一窗口开仓即匹配。关闭时需要窗口内至少有一个共同开仓方向。两种设置都以至少一组开仓的窗口数为分母。图表显示开仓时间覆盖，时间含义不明确的记录跳过。 [MQL5 成交时间和进出类型](https://www.mql5.com/en/docs/constants/tradingconstants/dealproperties)

币种切换只影响显示。如需在浏览器或访问地址之间迁移数据，可以导出 JSON 备份。

## 网站语言

浏览器首选语言为中文时默认显示简体中文，其他语言默认显示英文。右上角的语言选择会保存在当前浏览器。

## 开发与构建

需要 Node.js 20.19+ 或 22.12+，以及 `package.json` 中指定版本的 pnpm。

```sh
pnpm install --frozen-lockfile
pnpm run dev
pnpm run typecheck
pnpm test
pnpm run build
```

默认开发地址为 [http://127.0.0.1:5173/](http://127.0.0.1:5173/)。静态构建产物位于 `dist/`。SheetJS 在安装依赖时下载，并随网站打包。

在 Windows x64 的 Python 3.13 环境可构建三个桥接下载包。构建脚本将文件写入 `public/bridge-downloads/`。GitHub Pages 构建下载包时使用 `--profile production`。

```powershell
python -m pip install --only-binary=:all: -r bridge/requirements-build.txt
python scripts/package_trade_bridge.py --profile development
python -m unittest discover -s tests -p "test_*.py"
```

手动构建正式版时，先用 `--profile production` 打包桥接，再用 `pnpm run build --base=/analyzer-mt5/` 构建网站。

网页通过 `src/composables/useTradeWorkspace.ts` 共享状态。导入和本地存储代码位于 `src/lib/`。桌面桥接位于 `bridge/`，本机服务位于 `public/trade_bridge.py`。

## 开源许可

本项目的原创代码和文档采用 [MIT 许可证](LICENSE)。第三方组件遵循各自的许可证。

分发原版、修改版或本项目的实质部分时，须一并保留 MIT 许可全文，以及含作者和原项目链接的版权声明。署名示例为 [MT5 Analyzer 由 wujiesixing 开发](https://github.com/wujiesixing/analyzer-mt5)。
