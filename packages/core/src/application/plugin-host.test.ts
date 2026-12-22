import * as core from '@lite-wiki/core'
import { expect, test, vi } from 'vitest'
import { createPluginManifest } from '../../../../scripts/lib/plugin-fixtures.ts'
import type { StoreItem } from '../kernel/resources.ts'
import { type ApplicationHost, definePluginLifecycle, type PluginLifecycleHooks } from './contracts.ts'
import { ApplicationPluginHost } from './plugin-host.ts'

const add = (host: ApplicationPluginHost, id: string, module: PluginLifecycleHooks) =>
  host.register(createPluginManifest(id), () => module)

test('插件生命周期与启动/停止错误处理', testLifecycle)
test('激活返回无效值仍会执行已登记的清理', testInvalidActivation)
test('取消启动时等待已登记的清理，不接收迟到的激活', testCancellation)
test('Core 边界与插件注册校验', testBoundary)
test('保存 HTML 的快照改写按激活顺序应用，停止后移除', testSavedHtmlTransforms)

test('没有激活入口的插件仍参与依赖排序和生命周期', async () => {
  const host = new ApplicationPluginHost({} as ApplicationHost)
  host.register(createPluginManifest('a-consumer', { pluginDependencies: ['bridge'] }), () => {
    expect(host.lifecycle.listStates()).toContainEqual({ id: 'z-provider', state: 'active' })
    expect(host.lifecycle.listStates()).toContainEqual({ id: 'bridge', state: 'active' })
    return definePluginLifecycle({
      activate({ prepareResult }) {
        expect(prepareResult).toBeUndefined()
      }
    })
  })
  host.register({ id: 'bridge', version: '1', pluginDependencies: ['z-provider'] })
  add(host, 'z-provider', definePluginLifecycle({ activate() {} }))

  await host.lifecycle.start()
  expect(host.lifecycle.listStates().every(({ state }) => state === 'active')).toBe(true)
  await host.lifecycle.stop()
  expect(host.lifecycle.listStates()).toContainEqual({ id: 'bridge', state: 'stopped' })
})

test('等待依赖就绪再启动依赖方，停止时等待依赖方完成清理', async () => {
  const host = new ApplicationPluginHost({} as ApplicationHost)
  const log: string[] = []
  const providerEntered = Promise.withResolvers<void>()
  const releaseProvider = Promise.withResolvers<void>()
  const consumerStopping = Promise.withResolvers<void>()
  const releaseConsumer = Promise.withResolvers<void>()
  for (const [id, pluginDependencies] of [
    ['a-ui', ['b-view', 'z-provider']],
    ['b-view', ['z-provider']],
    ['z-provider', []]
  ] as const) {
    host.register(createPluginManifest(id, { pluginDependencies }), () => {
      log.push('load:' + id)
      return definePluginLifecycle({
        async activate({ signal, onDispose }) {
          if (id === 'z-provider') {
            providerEntered.resolve()
            await releaseProvider.promise
          }
          log.push('active:' + id)
          onDispose(async () => {
            expect(signal.aborted).toBe(true)
            if (id === 'a-ui') {
              consumerStopping.resolve()
              await releaseConsumer.promise
            }
            log.push('stop:' + id)
          })
        }
      })
    })
  }
  const start = host.lifecycle.start()
  await providerEntered.promise
  expect(log).toStrictEqual(['load:z-provider'])
  releaseProvider.resolve()
  await start
  const startup = ['load:z-provider', 'active:z-provider', 'load:b-view', 'active:b-view', 'load:a-ui', 'active:a-ui']
  const stop = host.lifecycle.stop()
  await consumerStopping.promise
  expect(log).toStrictEqual(startup)
  releaseConsumer.resolve()
  await stop
  expect(log).toStrictEqual([...startup, 'stop:a-ui', 'stop:b-view', 'stop:z-provider'])
})

test.each([
  { leafDependencies: ['missing-provider'], message: 'missing or disabled: a-ui -> z-provider -> missing-provider' },
  { leafDependencies: ['a-ui'], message: 'cycle: a-ui -> z-provider -> a-ui' }
])('无效激活图在求值入口前报出依赖链：$message', async ({ leafDependencies, message }) => {
  const host = new ApplicationPluginHost({} as ApplicationHost)
  const loaded: string[] = []
  for (const [id, pluginDependencies] of [
    ['a-independent', []],
    ['a-ui', ['z-provider']],
    ['z-provider', leafDependencies]
  ] as const) {
    host.register(createPluginManifest(id, { pluginDependencies }), () => {
      loaded.push(id)
      return definePluginLifecycle({ activate() {} })
    })
  }
  await expect(host.lifecycle.start()).rejects.toThrow(message)
  expect(loaded).toStrictEqual([])
})

test('依赖方入口求值失败会清理此前激活的提供方', async () => {
  const host = new ApplicationPluginHost({} as ApplicationHost)
  const log: string[] = []
  add(
    host,
    'z-provider',
    definePluginLifecycle({
      activate({ onDispose }) {
        log.push('active')
        onDispose(() => {
          log.push('cleanup')
        })
      }
    })
  )
  host.register(createPluginManifest('a-ui', { pluginDependencies: ['z-provider'] }), () => {
    log.push('loading')
    throw new Error('entry failed')
  })
  await expect(host.lifecycle.start()).rejects.toThrow('entry failed')
  expect(log).toStrictEqual(['active', 'loading', 'cleanup'])
  expect(host.lifecycle.diagnostics.list()).toContainEqual(
    expect.objectContaining({ source: 'a-ui', code: 'plugin-activation-failed' })
  )
})

test('取消启动时等正在求值的入口结束再停依赖，不激活取消的插件', async () => {
  const host = new ApplicationPluginHost({} as ApplicationHost)
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  let active = false
  let consumerActivated = false
  add(
    host,
    'z-provider',
    definePluginLifecycle({
      activate({ signal }) {
        active = true
        signal.addEventListener(
          'abort',
          () => {
            active = false
          },
          { once: true }
        )
      }
    })
  )
  host.register(createPluginManifest('a-ui', { pluginDependencies: ['z-provider'] }), async () => {
    entered.resolve()
    await release.promise
    expect(active).toBe(true)
    return definePluginLifecycle({
      activate() {
        consumerActivated = true
      }
    })
  })
  const start = host.lifecycle.start()
  await entered.promise
  const stop = host.lifecycle.stop()
  release.resolve()
  await expect(start).rejects.toMatchObject({ name: 'AbortError' })
  await stop
  expect(active).toBe(false)
  expect(consumerActivated).toBe(false)
})

async function testLifecycle() {
  const log: string[] = []
  const host = new ApplicationPluginHost({} as ApplicationHost)
  add(
    host,
    'second',
    definePluginLifecycle({
      activate({ onDispose }) {
        log.push('second')
        onDispose(() => {
          log.push('stop-second')
        })
      }
    })
  )
  add(
    host,
    'first',
    definePluginLifecycle({
      activate({ onDispose }) {
        log.push('first')
        onDispose(() => {
          log.push('stop-first')
        })
      }
    })
  )
  const first = host.lifecycle.start()
  expect(host.lifecycle.start()).toBe(first)
  await first
  expect(log).toStrictEqual(['first', 'second'])
  await host.lifecycle.stop()
  expect(log).toStrictEqual(['first', 'second', 'stop-second', 'stop-first'])
  await expect(host.lifecycle.start()).rejects.toThrow(/Cannot start/)

  const failed = new ApplicationPluginHost({} as ApplicationHost)
  let released = false
  let partialReleased = false
  add(
    failed,
    'first',
    definePluginLifecycle({
      activate({ onDispose }) {
        onDispose(() => {
          released = true
        })
      }
    })
  )
  add(
    failed,
    'second',
    definePluginLifecycle({
      activate(context) {
        context.signal.addEventListener(
          'abort',
          () => {
            log.push('plugin-handled-abort')
          },
          { once: true }
        )
        context.onDispose(async () => {
          await Promise.resolve()
          expect(released).toBe(false)
          partialReleased = true
        })
        throw new Error('activation failed')
      }
    })
  )
  await expect(failed.lifecycle.start()).rejects.toThrow(/activation failed/)
  expect(released).toBe(true)
  expect(partialReleased).toBe(true)
  expect(log.at(-1)).toBe('plugin-handled-abort')
  expect(failed.lifecycle.state).toBe('failed')

  const stops = new ApplicationPluginHost({} as ApplicationHost)
  add(
    stops,
    'first',
    definePluginLifecycle({
      activate({ onDispose }) {
        onDispose(() => {
          log.push('continued-cleanup')
        })
      }
    })
  )
  add(
    stops,
    'second',
    definePluginLifecycle({
      activate({ onDispose }) {
        onDispose(() => {
          log.push('earlier-cleanup')
          throw new Error('sync cleanup failed')
        })
        onDispose(async () => {
          await Promise.resolve()
          log.push('later-cleanup')
          throw new Error('async cleanup failed')
        })
      }
    })
  )
  await stops.lifecycle.start()
  await expect(stops.lifecycle.stop()).rejects.toMatchObject({
    message: 'Plugin deactivation failed.',
    errors: [new Error('async cleanup failed'), new Error('sync cleanup failed')]
  })
  expect(log.slice(-3)).toStrictEqual(['later-cleanup', 'earlier-cleanup', 'continued-cleanup'])
  expect(stops.lifecycle.state).toBe('stopped')
}

async function testSavedHtmlTransforms() {
  const item = (id: string): StoreItem => ({ id, content: { mimeType: 'text/plain', data: id }, fields: {} })
  const host = new ApplicationPluginHost({} as ApplicationHost)
  let registerAfterStop: (() => void) | undefined
  let registerInvalid: (() => void) | undefined
  for (const id of ['a-first', 'b-second', 'c-invalid']) {
    add(
      host,
      id,
      definePluginLifecycle({
        activate({ registerSavedHtmlTransform }) {
          registerAfterStop = () => registerSavedHtmlTransform(() => [])
          if (id === 'b-second')
            expect(() => registerSavedHtmlTransform('not a function' as unknown as () => [])).toThrow(
              'Invalid plugin saved HTML transform: b-second'
            )
          if (id === 'c-invalid')
            registerInvalid = () => registerSavedHtmlTransform(() => null as unknown as readonly StoreItem[])
          else registerSavedHtmlTransform((items) => [...items, item(id[0]!)])
        }
      })
    )
  }
  const original = [item('start')]
  expect(await host.transformSavedHtml(original), '启动前没有已激活的插件').toStrictEqual(original)

  await host.lifecycle.start()
  expect(await host.transformSavedHtml(original)).toStrictEqual([item('start'), item('a'), item('b')])
  registerInvalid!()
  await expect(host.transformSavedHtml(original)).rejects.toThrow(
    'Plugin saved HTML transform must return an array of Store items: c-invalid'
  )
  await host.lifecycle.stop()
  expect(await host.transformSavedHtml(original), '停止后不再改写').toStrictEqual(original)
  expect(registerAfterStop).toThrow(expect.objectContaining({ name: 'AbortError' }))
}

async function testInvalidActivation() {
  let invalidCleanups = 0
  const invalid = new ApplicationPluginHost({} as ApplicationHost)
  add(invalid, 'invalid-activation', {
    activate({ onDispose }) {
      onDispose(() => {
        invalidCleanups++
      })
      return { ui: { mount() {} } } as unknown as void
    }
  })
  await expect(invalid.lifecycle.start()).rejects.toThrow(/Plugin activate must not return a value/)
  await invalid.lifecycle.stop()
  expect(invalidCleanups).toBe(1)
}

async function testCancellation() {
  const entered = Promise.withResolvers<void>()
  const releaseActivation = Promise.withResolvers<void>()
  const lateDisposal = Promise.withResolvers<void>()
  const cleanupEntered = Promise.withResolvers<void>()
  const releaseCleanup = Promise.withResolvers<void>()
  const service = { dispose: vi.fn() }
  const publish = vi.fn()
  let cleanups = 0
  const host = new ApplicationPluginHost({} as ApplicationHost)
  add(
    host,
    'pending',
    definePluginLifecycle({
      async activate({ onDispose, signal }) {
        onDispose(async () => {
          cleanupEntered.resolve()
          await releaseCleanup.promise
          cleanups++
        })
        entered.resolve()
        await releaseActivation.promise
        if (signal.aborted) {
          expect(() => onDispose(() => {})).toThrow(signal.reason)
          service.dispose()
          lateDisposal.resolve()
          signal.throwIfAborted()
        }
        onDispose(() => service.dispose())
        publish(service)
      }
    })
  )
  const start = host.lifecycle.start()
  await entered.promise
  let stopped = false
  const stop = host.lifecycle.stop().then(() => {
    stopped = true
  })
  await cleanupEntered.promise
  expect(stopped).toBe(false)
  releaseCleanup.resolve()
  await expect(start).rejects.toMatchObject({ name: 'AbortError' })
  await stop
  expect(cleanups).toBe(1)
  expect(service.dispose).not.toHaveBeenCalled()
  releaseActivation.resolve()
  await lateDisposal.promise
  expect(service.dispose).toHaveBeenCalledTimes(1)
  expect(publish).not.toHaveBeenCalled()
  expect(host.lifecycle.listStates()).toEqual([{ id: 'pending', state: 'failed' }])
}

async function testBoundary() {
  for (const field of ['defineService', 'defineCommand', 'defineEvent', 'defineExtensionPoint', 'bindService']) {
    expect(field in core, 'Core 不规定插件 API：' + field).toBe(false)
  }
  const host = new ApplicationPluginHost({} as ApplicationHost)
  expect(() => add(host, 'INVALID', definePluginLifecycle({ activate() {} }))).toThrow(/Invalid plugin ID/)
  expect(() => host.register(createPluginManifest('missing-loader'))).toThrow(/activation entry requires a loader/)
  expect(() =>
    host.register({ id: 'no-entry', version: '1', pluginDependencies: [] }, () =>
      definePluginLifecycle({ activate() {} })
    )
  ).toThrow(/without an activation entry cannot have a loader/)
  add(host, 'valid', definePluginLifecycle({ activate() {} }))
  expect(() => add(host, 'valid', definePluginLifecycle({ activate() {} }))).toThrow(/already registered/)
  add(host, 'old-protocol', { consumes: {} } as unknown as PluginLifecycleHooks)
  await expect(host.lifecycle.start()).rejects.toThrow(/Unsupported plugin lifecycle field/)
}
