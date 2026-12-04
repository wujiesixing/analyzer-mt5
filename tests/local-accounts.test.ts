import test from 'node:test'
import assert from 'node:assert/strict'
import { effectScope } from 'vue'
import * as XLSX from 'xlsx'
import { createTradeWorkspace } from '../src/composables/useTradeWorkspace.ts'
import { importFile } from '../src/lib/importer.ts'
import { mt5AccountId } from '../src/lib/localAccounts.ts'

function report(server: string, profit: number, embeddedServer = true) {
  const rows = [
    ['账户:', embeddedServer ? `123 (USD, ${server})` : '123'],
    ['服务器:', server],
    ['货币:', 'USD'],
    ['时间', '品种', '类型', '手数', '盈利', '备注'],
    ['2026-01-02 13:00:00', 'XAUUSD', 'sell', 0.5, profit, 'EA_demo'],
  ]
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows))
  return new File([XLSX.write(workbook, { type: 'array', bookType: 'xlsx' })], `${server}.xlsx`)
}

test('同号异服的 Excel 数据分别保存，更新历史时保留同一账号的设置和规则', async () => {
  const scope = effectScope()
  const w = scope.run(() => createTradeWorkspace({ storage: null, confirm: () => true }))!
  try {
    assert.equal(w.isDemo.value, false)
    assert.equal(w.trades.value.length, 0)
    await w.loadFile(report('Broker-A', 30))
    const a = mt5AccountId({ login: '123', server: 'Broker-A' })
    const b = mt5AccountId({ login: '123', server: 'Broker-B' })
    assert.equal(w.activeAccountId.value, a)
    w.account.value = '账户甲'
    w.ruleName.value = '策略甲'
    w.ruleMagic.value = 'EA_'
    w.addRule()
    await w.loadFile(report('Broker-B', 55, false))
    assert.equal(w.activeAccountId.value, b)
    assert.equal(w.rules.value.length, 0)
    assert.equal(w.trades.value[0].net, 55)
    assert.equal(w.accountOptions.value.length, 3)

    await w.loadFile(report('broker-a', 42))
    assert.equal(w.activeAccountId.value, a)
    assert.equal(w.accountOptions.value.length, 3)
    assert.equal(w.account.value, '账户甲')
    assert.equal(w.rules.value[0].name, '策略甲')
    assert.equal(w.trades.value[0].net, 42)

    await w.clearData()
    assert.equal(w.trades.value.length, 0)
    assert.equal(w.rules.value[0].name, '策略甲')
    w.switchAccount(b)
    assert.equal(w.trades.value[0].net, 55)
  } finally {
    scope.stop()
  }
})

test('同时读取两个旧版存档键时保留不同服务器的账户历史', async () => {
  const snapshots = new Map<string, string>()
  for (const [key, server, profit] of [
    ['trade-lens-v1', 'Broker-A', 30],
    ['mt5-analyzer-v1', 'Broker-B', 55],
  ] as const) {
    const imported = await importFile(report(server, profit))
    snapshots.set(key, JSON.stringify({
      trades: imported.trades,
      report: imported.report,
      account: 'MT5 #123',
      currency: 'USD',
      initial: 1000,
      rules: [],
      isDemo: false,
      sourceMode: 'positions',
    }))
  }
  const scope = effectScope()
  try {
    const w = scope.run(() => createTradeWorkspace({
      storage: {
        getItem: (key) => snapshots.get(key) ?? null,
        setItem: (key, value) => { snapshots.set(key, value) },
      },
    }))!
    assert.equal(w.activeIdentity.value?.server, 'Broker-B')
    assert.equal(w.trades.value[0]?.net, 55)
    w.switchAccount(mt5AccountId({ login: '123', server: 'Broker-A' }))
    assert.equal(w.activeIdentity.value?.server, 'Broker-A')
    assert.equal(w.trades.value[0]?.net, 30)
  } finally {
    scope.stop()
  }
})
