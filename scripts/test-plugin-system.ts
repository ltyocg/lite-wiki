import assert from 'node:assert/strict'
import { type LiteWikiPlugin, PluginHost } from '../src/kernel/index.ts'

const log: string[] = []
const host = new PluginHost({
  kernelVersion: '1.0.0',
  capabilities: {
    'test.shared-value': '同一公开能力',
  },
})

const firstPartyPlugin: LiteWikiPlugin = {
  id: 'lite-wiki.first-party-test',
  version: '1.0.0',
  register(context) {
    assert.equal(context.capabilities.get<string>('test.shared-value'), '同一公开能力')
    assert.equal('register' in context.commands, false)
    assert.equal('register' in context.contributions, false)
    assert.equal('emit' in context.events, false)
    context.registerCommand({
      id: 'test.first-party-command',
      execute() {
        log.push('first-party-command')
        return 'first-party-result'
      },
    })
    context.registerContribution('test.extension', 'first-party', { kind: 'first-party' })
    log.push('register:first-party')
  },
  activate() {
    log.push('activate:first-party')
  },
  deactivate(context) {
    assert.equal(context.capabilities.get<string>('test.shared-value'), '同一公开能力')
    log.push('deactivate:first-party')
  },
}

const externalPlugin: LiteWikiPlugin = {
  id: 'example.external-test',
  version: '2.0.0',
  requires: { 'lite-wiki.first-party-test': '^1.0.0' },
  register(context) {
    assert.equal(context.capabilities.get<string>('test.shared-value'), '同一公开能力')
    context.registerCommand({
      id: 'test.external-command',
      execute() {
        log.push('external-command')
        return 'external-result'
      },
    })
    context.registerEvent('test.event', (payload: string) => log.push(`event:${payload}`))
    context.registerContribution('test.extension', 'external', { kind: 'external' })
    log.push('register:external')
  },
  activate() {
    log.push('activate:external')
  },
  deactivate(context) {
    assert.equal(context.capabilities.get<string>('test.shared-value'), '同一公开能力')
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
assert.equal(await host.commands.execute('test.first-party-command', undefined), 'first-party-result')
assert.equal(await host.commands.execute('test.external-command', undefined), 'external-result')
host.events.emit('test.event', 'payload')
assert.equal(log.at(-1), 'event:payload')
assert.deepEqual(host.contributions.list('test.extension'), [
  { id: 'first-party', value: { kind: 'first-party' } },
  { id: 'external', value: { kind: 'external' } },
])

await host.stop()
assert.deepEqual(log.slice(-2), ['deactivate:external', 'deactivate:first-party'])
assert.equal(host.commands.has('test.first-party-command'), false)
assert.equal(host.contributions.list('test.extension').length, 0)

const missingDependencyHost = new PluginHost({ kernelVersion: '1.0.0' })
missingDependencyHost.register({
  id: 'example.missing-dependency',
  version: '1.0.0',
  requires: { 'example.not-installed': '^1.0.0' },
  register() {},
})
await assert.rejects(() => missingDependencyHost.start(), /缺少依赖/)

const cycleHost = new PluginHost({ kernelVersion: '1.0.0' })
cycleHost.register({
  id: 'example.cycle-a',
  version: '1.0.0',
  requires: { 'example.cycle-b': '*' },
  register() {},
})
cycleHost.register({
  id: 'example.cycle-b',
  version: '1.0.0',
  requires: { 'example.cycle-a': '*' },
  register() {},
})
await assert.rejects(() => cycleHost.start(), /依赖存在循环/)

const duplicateHost = new PluginHost({ kernelVersion: '1.0.0' })
duplicateHost.register({ id: 'example.duplicate', version: '1.0.0', register() {} })
assert.throws(
  () => duplicateHost.register({ id: 'example.duplicate', version: '1.0.0', register() {} }),
  /插件 ID 已注册/,
)

console.log('微内核插件契约、同权 capability、生命周期和依赖解析测试通过。')
