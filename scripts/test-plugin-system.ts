import { type Plugin, PluginHost } from '@lite-wiki/core'
import assert from 'node:assert/strict'

const log: string[] = []
let externalPluginSignal: AbortSignal | undefined
const host = new PluginHost()

const firstPartyPlugin: Plugin = {
  id: '@lite-wiki/first-party-test',
  version: '1.0.0',
  register(context) {
    assert.equal('register' in context.contributions, false)
    assert.equal('emit' in context.events, false)
    assert.equal('dispatchEvent' in context.events, false)
    context.registerContribution('test.extension/first-party', { kind: 'first-party' })
    log.push('register:first-party')
  },
  activate() {
    log.push('activate:first-party')
  },
  deactivate() {
    log.push('deactivate:first-party')
  },
}

const externalPlugin: Plugin = {
  id: '@example/external-test',
  version: 'dev',
  requires: ['@lite-wiki/first-party-test'],
  register(context) {
    externalPluginSignal = context.signal
    context.registerEvent('test.event', (payload: string) => log.push(`event:${payload}`))
    context.registerContribution('test.extension/external', { kind: 'external' })
    log.push('register:external')
  },
  activate() {
    log.push('activate:external')
  },
  deactivate() {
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
assert.deepEqual(host.contributions.list(), [
  { key: 'test.extension/first-party', value: { kind: 'first-party' } },
  { key: 'test.extension/external', value: { kind: 'external' } },
])

await host.stop()
assert.deepEqual(log.slice(-2), ['deactivate:external', 'deactivate:first-party'])
assert.equal(host.contributions.list().length, 0)
assert.equal(externalPluginSignal?.aborted, true)
const logLengthAfterStop = log.length
host.events.dispatchEvent(new CustomEvent('test.event', { detail: 'after-stop' }))
assert.equal(log.length, logLengthAfterStop)

const missingDependencyHost = new PluginHost()
missingDependencyHost.register({
  id: '@example/missing-dependency',
  version: '1.0.0',
  requires: ['@example/not-installed'],
  register() {},
})
await assert.rejects(() => missingDependencyHost.start(), /is missing dependency/)

const cycleHost = new PluginHost()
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
await assert.rejects(() => cycleHost.start(), /dependency cycle/)

const duplicateHost = new PluginHost()
duplicateHost.register({ id: '@example/duplicate', version: '1.0.0', register() {} })
assert.throws(
  () => duplicateHost.register({ id: '@example/duplicate', version: '1.0.0', register() {} }),
  /Plugin ID already registered/,
)

const metadataHost = new PluginHost()
assert.throws(
  () => metadataHost.register({ id: '-invalid-plugin', version: '1.0.0', register() {} }),
  /Invalid plugin ID format/,
)
assert.throws(
  () =>
    metadataHost.register(
      { id: '@example/runtime', version: '1.0.0', register() {} },
      { id: '@example/manifest', version: '1.0.0' },
    ),
  /Manifest and runtime plugin ID mismatch/,
)

console.log('微内核插件契约、生命周期和依赖解析测试通过。')
