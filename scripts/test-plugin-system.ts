import { defineCapability, type LiteWikiPlugin } from '@lite-wiki/core'
import assert from 'node:assert/strict'
import { PluginHost } from '../packages/core/src/kernel/plugin-host.ts'
import { bindCapability } from '../packages/core/src/kernel/plugin-types.ts'

const log: string[] = []
let externalPluginSignal: AbortSignal | undefined
const sharedCapability = defineCapability<string>('test.shared-value')
const host = new PluginHost({
  capabilities: [bindCapability(sharedCapability, '同一公开能力')],
})
assert.throws(
  () =>
    new PluginHost({
      capabilities: [
        bindCapability(sharedCapability, '第一个实现'),
        bindCapability(defineCapability<string>('test.shared-value'), '重复实现'),
      ],
    }),
  /能力已注册/,
)

const firstPartyPlugin: LiteWikiPlugin = {
  id: '@lite-wiki/first-party-test',
  version: '1.0.0',
  register(context) {
    assert.equal(context.capabilities.get(sharedCapability), '同一公开能力')
    assert.equal('register' in context.contributions, false)
    assert.equal('emit' in context.events, false)
    assert.equal('dispatchEvent' in context.events, false)
    context.registerContribution('test.extension', 'first-party', { kind: 'first-party' })
    log.push('register:first-party')
  },
  activate() {
    log.push('activate:first-party')
  },
  deactivate(context) {
    assert.equal(context.capabilities.get(sharedCapability), '同一公开能力')
    log.push('deactivate:first-party')
  },
}

const externalPlugin: LiteWikiPlugin = {
  id: '@example/external-test',
  version: 'dev',
  requires: ['@lite-wiki/first-party-test'],
  register(context) {
    externalPluginSignal = context.signal
    assert.equal(context.capabilities.get(sharedCapability), '同一公开能力')
    context.registerEvent('test.event', (payload: string) => log.push(`event:${payload}`))
    context.registerContribution('test.extension', 'external', { kind: 'external' })
    log.push('register:external')
  },
  activate() {
    log.push('activate:external')
  },
  deactivate(context) {
    assert.equal(context.capabilities.get(sharedCapability), '同一公开能力')
    log.push('deactivate:external')
  },
}

host.register(externalPlugin)
host.register(firstPartyPlugin)
await host.start()

assert.equal(host.state, 'active')
assert.deepEqual(log.slice(0, 4), [
  'register:first-party',
  'register:external',
  'activate:first-party',
  'activate:external',
])
host.events.dispatchEvent(new CustomEvent('test.event', { detail: 'payload' }))
assert.equal(log.at(-1), 'event:payload')
assert.deepEqual(host.contributions.list('test.extension'), [
  { id: 'first-party', value: { kind: 'first-party' } },
  { id: 'external', value: { kind: 'external' } },
])

await host.stop()
assert.deepEqual(log.slice(-2), ['deactivate:external', 'deactivate:first-party'])
assert.equal(host.contributions.list('test.extension').length, 0)
assert.equal(externalPluginSignal?.aborted, true)
const logLengthAfterStop = log.length
host.events.dispatchEvent(new CustomEvent('test.event', { detail: 'after-stop' }))
assert.equal(log.length, logLengthAfterStop)

const missingDependencyHost = new PluginHost({})
missingDependencyHost.register({
  id: '@example/missing-dependency',
  version: '1.0.0',
  requires: ['@example/not-installed'],
  register() {},
})
await assert.rejects(() => missingDependencyHost.start(), /缺少依赖/)

const cycleHost = new PluginHost({})
cycleHost.register({
  id: '@example/cycle-a',
  version: '1.0.0',
  requires: ['@example/cycle-b'],
  register() {},
})
cycleHost.register({
  id: '@example/cycle-b',
  version: '1.0.0',
  requires: ['@example/cycle-a'],
  register() {},
})
await assert.rejects(() => cycleHost.start(), /依赖存在循环/)

const duplicateHost = new PluginHost({})
duplicateHost.register({ id: '@example/duplicate', version: '1.0.0', register() {} })
assert.throws(
  () => duplicateHost.register({ id: '@example/duplicate', version: '1.0.0', register() {} }),
  /插件 ID 已注册/,
)

const metadataHost = new PluginHost({})
assert.throws(
  () => metadataHost.register({ id: '-invalid-plugin', version: '1.0.0', register() {} }),
  /插件 ID 格式非法/,
)
assert.throws(
  () =>
    metadataHost.register(
      { id: '@example/runtime', version: '1.0.0', register() {} },
      { id: '@example/manifest', version: '1.0.0' },
    ),
  /Manifest 与运行时插件 ID 不一致/,
)

console.log('微内核插件契约、同权 capability、生命周期和依赖解析测试通过。')
