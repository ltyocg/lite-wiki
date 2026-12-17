import { expect, test } from 'vitest'
import { PluginLifecycle } from './plugin-lifecycle.ts'
import { ResourceStore } from './resources.ts'

test('在场的可选提供者先激活且后清理，不在场不阻止消费方启动', async () => {
  for (const withProvider of [false, true]) {
    const lifecycle = new PluginLifecycle()
    const events: string[] = []
    const register = (id: string, optionalPluginDependencies?: string[]) =>
      lifecycle.register({ id, pluginDependencies: [], optionalPluginDependencies }, ({ onDispose }) => {
        events.push(id)
        onDispose(() => {
          events.push(`stop:${id}`)
        })
      })
    register('a-consumer', ['z-provider'])
    if (withProvider) register('z-provider')
    await lifecycle.start()
    await lifecycle.stop()
    expect(events).toEqual(
      withProvider
        ? ['z-provider', 'a-consumer', 'stop:a-consumer', 'stop:z-provider']
        : ['a-consumer', 'stop:a-consumer']
    )
  }
})

test('无 DOM、无应用宿主也能从物理快照规划和运行插件生命周期', async () => {
  expect(typeof document).toBe('undefined')
  const store = ResourceStore.fromSnapshot([
    { id: 'config', readonly: true, content: { mimeType: 'text/plain', data: 'base' } },
    { id: 'config', content: { mimeType: 'text/plain', data: 'override' } }
  ])
  const lifecycle = new PluginLifecycle()
  const events: string[] = []
  lifecycle.register({ id: 'a-ui', pluginDependencies: ['bridge'] }, ({ pluginId, signal, onDispose }) => {
    events.push(`${pluginId}:${store.getResource('config')?.content.data}`)
    expect(lifecycle.listStates()).toContainEqual({ id: 'bridge', state: 'active' })
    onDispose(() => {
      expect(signal.aborted).toBe(true)
      events.push('stop-ui')
    })
  })
  lifecycle.register({ id: 'bridge', pluginDependencies: ['z-provider'] })
  lifecycle.register({ id: 'z-provider', pluginDependencies: [] }, ({ onDispose }) => {
    events.push('provider')
    onDispose(() => {
      events.push('stop-provider')
    })
  })
  await lifecycle.start()
  expect(events).toEqual(['provider', 'a-ui:override'])
  const stopping = lifecycle.stop()
  expect(lifecycle.stop()).toBe(stopping)
  await stopping
  expect(events).toEqual(['provider', 'a-ui:override', 'stop-ui', 'stop-provider'])
  expect(lifecycle.listStates().every(({ state }) => state === 'stopped')).toBe(true)
})

test.each(['取消', '激活失败'])('%s会按依赖逆序完成部分启动的清理', async (mode) => {
  const lifecycle = new PluginLifecycle()
  const entered = Promise.withResolvers<void>()
  const cleaned = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const events: string[] = []
  lifecycle.register({ id: 'provider', pluginDependencies: [] }, ({ onDispose }) => {
    onDispose(() => {
      events.push('provider')
    })
  })
  lifecycle.register({ id: 'consumer', pluginDependencies: ['provider'] }, async ({ signal, onDispose }) => {
    onDispose(async () => {
      cleaned.resolve()
      await release.promise
      events.push('consumer')
    })
    entered.resolve()
    if (mode === '激活失败') throw new Error('activation failed')
    await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))
    signal.throwIfAborted()
  })
  const startup = lifecycle.start()
  const result = expect(startup).rejects.toThrow(mode === '取消' ? /abort/i : 'activation failed')
  await entered.promise
  const stopping = mode === '取消' ? lifecycle.stop() : undefined
  await cleaned.promise
  expect(events).toEqual([])
  release.resolve()
  await result
  await stopping
  expect(events).toEqual(['consumer', 'provider'])
  expect(lifecycle.diagnostics.list()).toContainEqual(
    expect.objectContaining({ source: 'consumer', code: 'plugin-activation-failed' })
  )
})
