# MT5 Analyzer

[简体中文](README_zh.md)

Analyze MetaTrader 5 trade history in your browser. Import an Excel or HTML report, or read an account from a running MT5 terminal through Trade Bridge. The site uses Vue, TypeScript, Vite, ECharts and SheetJS. Trade history, account settings and strategy rules are stored in the browser's IndexedDB.

## Use Trade Bridge

1. Open **Local MT5** on the website and download the bridge for your operating system.
2. Open Trade Bridge, select the existing `terminal64.exe` installation and check **Allowed website address**. Select **Start bridge** on the first run. Subsequent launches use the saved terminal and website.
3. Copy the pairing code into **Local MT5**. If your browser asks, allow local network access. Choose **Read current account**, or select **Get terminal accounts** and choose another account to sign in and read. If MT5 needs a password, enter the account's investor password.
4. Switch between imported or previously read accounts using the sidebar. Choose **Local MT5** again when you want to change which account is signed in to the terminal.

| Platform | Open the desktop bridge |
| --- | --- |
| Windows x64 | Double-click the latest `TradeBridge-Windows-x64-<version>.exe`. It includes Python and the required dependencies. |
| macOS | Extract the Wine preview and open `TradeBridge.command`. It uses the Wine installation and prefix used by MT5. |
| Linux | Extract the Wine preview and run `TradeBridge.desktop`, or run `TradeBridge.sh` as a program. Use the same Wine prefix as MT5. |

Set `WINEPREFIX` and `TRADE_BRIDGE_WINE` for a custom Wine installation. The macOS and Linux packages are previews. The desktop app and command-line instructions are in English. Windows requires x64. [MT5 for macOS](https://www.metatrader5.com/en/terminal/help/start_advanced/install_mac) · [MT5 for Linux](https://www.metatrader5.com/en/terminal/help/start_advanced/install_linux) · [MetaTrader5 Python wheels](https://pypi.org/project/metatrader5/#files)

| Build | Default website address |
| --- | --- |
| Development | [http://127.0.0.1:5173/](http://127.0.0.1:5173/) |
| Production | [https://wujiesixing.github.io/analyzer-mt5/](https://wujiesixing.github.io/analyzer-mt5/) |

Trade Bridge attempts to connect to the selected MT5 as it starts. The MT5 integration opens the terminal when needed. Once MT5 is signed in and connected, you can read the account from the site. If MT5 takes longer to start, retry from the site after the terminal connects. [MT5 Python connection](https://www.mql5.com/en/docs/python_metatrader5/mt5initialize_py)

**Start at sign-in** and **Minimize to system tray** are enabled by default. The first successful bridge start saves your settings and registers startup for your desktop account. A sign-in launch waits for the tray icon and hides the bridge window. Use **Open Trade Bridge** in the tray menu to restore the window. Use **Exit** to stop the bridge. Reopen Trade Bridge from its new location if you move the downloaded executable or launcher.

**Check for updates at startup** is enabled by default. The desktop app checks the published version on GitHub Pages in the background. When a newer version is available, **Download update** opens the latest package for your system. Exit the running bridge before replacing it, then open the new version to reuse your settings and refresh the sign-in launch path.

**Get terminal accounts** reads the MT5 Navigator when available and combines its accounts with those known to the browser. If accounts are missing, expand **Navigator → Accounts** in MT5 and get the list again. **Enter a different account** opens the account number, broker server and investor password fields.

The bridge listens on `127.0.0.1:8765` and checks the configured website origin and pairing code. It issues a new code whenever it starts. The website keeps the code for the current tab and clears the password after submission. Live reads and manual file imports stay on your device.

### Refresh a linked account

Select **Refresh MT5 data** to update the current analysis account from MT5. The terminal must be signed in to the same account and broker server. Refresh keeps strategy rules and applies the current filters to the updated history. A failed refresh leaves the last saved data available.

After a successful read, you can enable **Auto-refresh every minute**. It starts off disabled and remembers your preference. It runs in a visible tab for the linked account. Refresh pauses after an error, such as when you switch accounts in MT5. Use a successful manual refresh or read the account from **Local MT5** to resume.

### Run the Python script

Run the downloaded script with 64-bit Windows Python. Replace the terminal path with your own. You can change its allowed website address with `--origin`.

```powershell
python -m pip install MetaTrader5==5.0.6231
python .\trade_bridge.py --terminal "C:\Program Files\MetaTrader 5\terminal64.exe"
```

## Import reports and analyze trades

- Import MT5 history or `ReportTester` exports in `.xlsx`, `.xls`, `.csv`, `.html` or `.htm`. Chinese and English report headers are supported. MT5's UTF-16 HTML is decoded locally and report times are displayed as exported.
- A history report uses closed positions for trade statistics. Deals and orders supply opening comments, balance changes and cash flows. When a report has only deals, opening and closing deals reconstruct positions and combine partial closes. An exit deal without its opening record still contributes its reported result. Its position side is inferred from the close. Unknown opening details and the closed volume of an unmatched reversal are left blank.
- Use the download template for other spreadsheets. Include open and close times or a single time, the instrument, the side and profit. Order number, volume, costs, Magic, comment and prices are optional.
- Reimport an account with the same broker server and number to update its history and keep its strategy rules. Reports with an unknown account or server are stored separately.
- Use the account overview, trade and cash-flow tables, performance charts, monthly P&L, instrument statistics and net P&L correlation. Filters cover dates, instruments, strategies, direction and weekday. Create strategy rules from opening-comment prefixes.
- Export filtered trades as Excel, print the report or save it as a PDF. Use **Settings & backup** to back up or restore one account, manage saved rules and clear local history. The site can restore backups from older versions.

The importer uses the first recognized worksheet. It matches historical position tickets to opening orders for strategy comments. Closing stop-loss and take-profit comments are excluded from strategy matching. Magic stays blank when it is absent from the source.

### How statistics are calculated

- Net P&L adds signed commission, swap and fees to trade profit. Profit factor divides gains on profitable closed trades by the absolute losses on losing trades. Maximum drawdown and recovery factor use the closed-trade P&L curve. This keeps deposits, withdrawals and unrealized losses out of the trade drawdown.
- The account balance chart uses the reported ledger or reconstructs settled balance from bridge deals and the current balance. Credit remains separate. For return calculations, the selected date range starts with the preceding balance and the return index compounds period returns after removing external deposits and withdrawals. Interest, commissions and other settled adjustments affect balance returns. This series measures settled balance, while the equity snapshot includes unrealized P&L. The monthly average is compounded over the calendar months spanned.
- Sharpe uses cash-flow-adjusted daily balance returns when the account ledger is available. Instrument, strategy, side and weekday filters use the selected closed trades. Their daily P&L is divided by the preceding balance on the trade curve, as it is for reports without a ledger. Idle weekdays within the sample contribute zero. The calculation uses population standard deviation, zero risk-free rate and √252 annualization. Undefined ratios appear as a dash.
- The correlation matrix defaults to **Spearman, daily, with at least 30 shared trading days**. It sums closed-trade net P&L using the report's close dates, by day, calendar week (Monday to Sunday), or calendar month. Each pair uses periods in which both groups closed trades, including periods with zero net P&L from trades. Hover over a cell to see its matched sample count. Insufficient overlap and constant series appear as a dash.
- Spearman ranks each group's net P&L on the paired periods and uses average ranks for ties. Pearson compares the linear relationship between the original net P&L sums. [NIST on Spearman](https://www.itl.nist.gov/div898/software/dataplot/refman2/ch2/rankcorr.pdf) · [R on pairing and ranking](https://stat.ethz.ch/R-manual/R-devel/library/stats/html/cor.html) · [SciPy on Pearson](https://docs.scipy.org/doc/scipy/reference/generated/scipy.stats.pearsonr.html)
- **P&L sign agreement** is the percentage of paired periods when both groups made a profit or both made a loss. Periods with zero net P&L in either group are excluded. A high percentage can also reflect frequent profits or losses in both groups. Both amount correlations use all matched net P&L, including gains, losses and breakeven amounts.
- Choose a minimum of **12, 30, 60, or 120** matched periods. The exploratory 12-period option can use a year of shared monthly observations. The 30-period default balances overlap and sample variability, and 60 and 120 let you require longer histories. For illustration, with independent bivariate normal observations and an observed Pearson correlation of zero, the approximate 95% Fisher interval half-widths at these sample sizes are 0.57, 0.36, 0.25, and 0.18. The thresholds control when the app displays a historical estimate. Its uncertainty depends on the data, including serial dependence. [Bonett and Wright on sample size](https://www.cambridge.org/core/journals/psychometrika/article/abs/sample-size-requirements-for-estimating-pearson-kendall-and-spearman-correlations/840CA9F25E521DBD1C389D48638CE2F1) · [Penn State on Fisher intervals](https://online.stat.psu.edu/stat505/Lesson05)

- **Opening overlap** compares the opening times of imported closed and currently open positions. Fixed windows use the report clock. The choices are 1, 5, or 15 minutes, 1 hour, and 1 calendar day. The default is 5 minutes. Each pair is compared over the intersection of its groups' known opening date ranges. Each group contributes at most once per window. After each group meets the selected minimum active windows, the score is matching windows divided by windows active in either group. The default minimum is 30 per group, with 12, 60, and 120 also available. [Jaccard similarity](https://docs.scipy.org/doc/scipy/reference/generated/scipy.spatial.distance.jaccard.html) · [MQL5 chart periods](https://www.mql5.com/en/docs/constants/chartconstants/enum_timeframes)
- In Opening overlap, **Include opposite directions** is on by default. Openings in the same window count as a match. Turn it off to require at least one shared opening direction in that window. The denominator stays the number of windows active in either group. The chart reports timestamp coverage and skips records with ambiguous opening times. [MQL5 deal timestamps and entry types](https://www.mql5.com/en/docs/constants/tradingconstants/dealproperties)

Currency selection changes display units. Export a JSON backup to transfer data between browsers or site addresses.

## Website language

The site opens in Simplified Chinese if the browser's primary language is Chinese and in English for other languages. The selector in the top bar saves your choice in this browser.

## Develop and build

Use Node.js 20.19+ or 22.12+ and the pnpm version specified in `package.json`.

```sh
pnpm install --frozen-lockfile
pnpm run dev
pnpm run typecheck
pnpm test
pnpm run build
```

Vite serves the development site at [http://127.0.0.1:5173/](http://127.0.0.1:5173/). The static build is in `dist/`. SheetJS is downloaded when installing dependencies and bundled with the site.

Build the three bridge downloads on Windows x64 with Python 3.13. The build script writes to `public/bridge-downloads/`. GitHub Pages uses `--profile production` when building its downloadable bridge packages.

```powershell
python -m pip install --only-binary=:all: -r bridge/requirements-build.txt
python scripts/package_trade_bridge.py --profile development
python -m unittest discover -s tests -p "test_*.py"
```

For a manual production build, package the bridge with `--profile production` before compiling the website with `pnpm run build --base=/analyzer-mt5/`.

Web state is shared through `src/composables/useTradeWorkspace.ts`. Importers and local storage are in `src/lib/`. The desktop bridge is in `bridge/` and the loopback service is in `public/trade_bridge.py`.

## License

This project's original code and documentation are licensed under the [MIT License](LICENSE). Third-party components are subject to their own licenses.

When redistributing the original project, a modified version, or a substantial portion, include the MIT license text and retain the copyright notice with the author and original project URL. A visible credit can read [MT5 Analyzer by wujiesixing](https://github.com/wujiesixing/analyzer-mt5).
