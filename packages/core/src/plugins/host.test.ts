import * as core from '@lite-wiki/core'
import { expect, test } from 'vitest'
import { createPluginManifest } from '../../../../scripts/lib/plugin-fixtures.ts'
import { PluginHost } from './host.ts'
import { definePlugin, type PluginModule } from './manifest.ts'

const add = (host: PluginHost, id: string, module: PluginModule) =>
  host.register(createPluginManifest(id), () => module)

test('插件生命周期与启动/停止错误处理', testLifecycle)
test('Shell 扩展的挂载与唯一性校验', testShell)
test('取消启动时等待已登记的清理，不接收迟到的 Shell', testCancellation)
test('Core 边界与插件注册校验', testBoundary)

test('等待依赖就绪再启动依赖方，停止时等待依赖方完成清理', async () => {
  const host = new PluginHost()
  const log: string[] = []
  const providerEntered = Promise.withResolvers<void>()
  const releaseProvider = Promise.withResolvers<void>()
  const consumerStopping = Promise.withResolvers<void>()
  const releaseConsumer = Promise.withResolvers<void>()
  for (const [id, pluginDependencies] of [
    ['a-shell', ['b-view', 'z-provider']],
    ['b-view', ['z-provider']],
    ['z-provider', []]
  ] as const) {
    host.register(createPluginManifest(id, { pluginDependencies }), () => {
      log.push('load:' + id)
      return definePlugin({
        async activate({ signal, onDispose }) {
          if (id === 'z-provider') {
            providerEntered.resolve()
            await releaseProvider.promise
          }
          log.push('active:' + id)
          onDispose(async () => {
            expect(signal.aborted).toBe(true)
            if (id === 'a-shell') {
              consumerStopping.resolve()
              await releaseConsumer.promise
            }
            log.push('stop:' + id)
          })
        }
      })
    })
  }
  const start = host.start()
  await providerEntered.promise
  expect(log).toStrictEqual(['load:z-provider'])
  releaseProvider.resolve()
  await start
  const startup = [
    'load:z-provider',
    'active:z-provider',
    'load:b-view',
    'active:b-view',
    'load:a-shell',
    'active:a-shell'
  ]
  const stop = host.stop()
  await consumerStopping.promise
  expect(log).toStrictEqual(startup)
  releaseConsumer.resolve()
  await stop
  expect(log).toStrictEqual([...startup, 'stop:a-shell', 'stop:b-view', 'stop:z-provider'])
})

test.each([
  { leafDependencies: ['missing-provider'], message: 'missing or disabled: a-shell -> z-provider -> missing-provider' },
  { leafDependencies: ['a-shell'], message: 'cycle: a-shell -> z-provider -> a-shell' }
])('无效激活图在求值入口前报出依赖链：$message', async ({ leafDependencies, message }) => {
  const host = new PluginHost()
  const loaded: string[] = []
  for (const [id, pluginDependencies] of [
    ['a-independent', []],
    ['a-shell', ['z-provider']],
    ['z-provider', leafDependencies]
  ] as const) {
    host.register(createPluginManifest(id, { pluginDependencies }), () => {
      loaded.push(id)
      return definePlugin({})
    })
  }
  await expect(host.start()).rejects.toThrow(message)
  expect(loaded).toStrictEqual([])
})

test('依赖方入口求值失败会清理此前激活的提供方', async () => {
  const host = new PluginHost()
  const log: string[] = []
  add(
    host,
    'z-provider',
    definePlugin({
      activate({ onDispose }) {
        log.push('active')
        onDispose(() => {
          log.push('cleanup')
        })
      }
    })
  )
  host.register(createPluginManifest('a-shell', { pluginDependencies: ['z-provider'] }), () => {
    log.push('loading')
    throw new Error('entry failed')
  })
  await expect(host.start()).rejects.toThrow('entry failed')
  expect(log).toStrictEqual(['active', 'loading', 'cleanup'])
  expect(host.diagnostics.list()).toContainEqual(
    expect.objectContaining({ source: 'a-shell', code: 'plugin-startup-failed' })
  )
})

test('取消启动时等正在求值的入口结束再停依赖，不激活取消的插件', async () => {
  const host = new PluginHost()
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  let active = false
  let consumerActivated = false
  add(
    host,
    'z-provider',
    definePlugin({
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
  host.register(createPluginManifest('a-shell', { pluginDependencies: ['z-provider'] }), async () => {
    entered.resolve()
    await release.promise
    expect(active).toBe(true)
    return definePlugin({
      activate() {
        consumerActivated = true
      }
    })
  })
  const start = host.start()
  await entered.promise
  const stop = host.stop()
  release.resolve()
  await expect(start).rejects.toMatchObject({ name: 'AbortError' })
  await stop
  expect(active).toBe(false)
  expect(consumerActivated).toBe(false)
})

async function testLifecycle() {
  const log: string[] = []
  const host = new PluginHost()
  add(
    host,
    'second',
    definePlugin({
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
    definePlugin({
      activate({ onDispose }) {
        log.push('first')
        onDispose(() => {
          log.push('stop-first')
        })
      }
    })
  )
  const first = host.start()
  expect(host.start()).toBe(first)
  await first
  expect(log).toStrictEqual(['first', 'second'])
  await host.stop()
  expect(log).toStrictEqual(['first', 'second', 'stop-second', 'stop-first'])
  await expect(host.start()).rejects.toThrow(/Cannot start/)

  const failed = new PluginHost()
  let released = false
  let partialReleased = false
  add(
    failed,
    'first',
    definePlugin({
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
    definePlugin({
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
  await expect(failed.start()).rejects.toThrow(/activation failed/)
  expect(released).toBe(true)
  expect(partialReleased).toBe(true)
  expect(log.at(-1)).toBe('plugin-handled-abort')
  expect(failed.state).toBe('failed')

  const stops = new PluginHost()
  add(
    stops,
    'first',
    definePlugin({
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
    definePlugin({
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
  await stops.start()
  await expect(stops.stop()).rejects.toMatchObject({
    message: 'Plugin stop failed.',
    errors: [new Error('async cleanup failed'), new Error('sync cleanup failed')]
  })
  expect(log.slice(-3)).toStrictEqual(['later-cleanup', 'earlier-cleanup', 'continued-cleanup'])
  expect(stops.state).toBe('stopped')
}

async function testShell() {
  const host = new PluginHost({ requireShell: true })
  let mounted = false
  add(
    host,
    'shell',
    definePlugin({
      activate() {
        return {
          shell: {
            mount() {
              mounted = true
            }
          }
        }
      }
    })
  )
  await host.start()
  const shell = host.requireShell()
  expect(shell.pluginId).toBe('shell')
  await shell.shell.mount({} as Parameters<typeof shell.shell.mount>[0])
  expect(mounted).toBe(true)
  await host.stop()
  expect(() => host.requireShell()).toThrow(/exactly one Shell/)

  const missing = new PluginHost({ requireShell: true })
  add(missing, 'library', definePlugin({}))
  await expect(missing.start()).rejects.toThrow(/exactly one Shell/)

  const duplicate = new PluginHost({ requireShell: true })
  for (const id of ['one', 'two'])
    add(
      duplicate,
      id,
      definePlugin({
        activate() {
          return {
            shell: {
              mount() {}
            }
          }
        }
      })
    )
  await expect(duplicate.start()).rejects.toThrow(/exactly one Shell/)

  let invalidCleanups = 0
  const invalid = new PluginHost()
  add(
    invalid,
    'invalid-shell',
    definePlugin({
      activate({ onDispose }) {
        onDispose(() => {
          invalidCleanups++
        })
        return { shell: {} as import('@lite-wiki/core').IApplicationShell }
      }
    })
  )
  await expect(invalid.start()).rejects.toThrow(/Invalid Application Shell/)
  await invalid.stop()
  expect(invalidCleanups, 'Core 扩展校验失败时仍执行已登记的清理').toBe(1)
}

async function testCancellation() {
  const entered = Promise.withResolvers<void>()
  const releaseActivation = Promise.withResolvers<void>()
  const activationReturned = Promise.withResolvers<void>()
  const cleanupEntered = Promise.withResolvers<void>()
  const releaseCleanup = Promise.withResolvers<void>()
  let cleanups = 0
  const host = new PluginHost()
  add(
    host,
    'pending',
    definePlugin({
      async activate({ onDispose, signal }) {
        onDispose(async () => {
          cleanupEntered.resolve()
          await releaseCleanup.promise
          cleanups++
        })
        entered.resolve()
        await releaseActivation.promise
        expect(() => onDispose(() => {
        })).toThrow(signal.reason)
        activationReturned.resolve()
        return {
          shell: {
            mount() {
            }
          }
        }
      }
    })
  )
  const start = host.start()
  await entered.promise
  let stopped = false
  const stop = host.stop().then(() => {
    stopped = true
  })
  await cleanupEntered.promise
  expect(stopped).toBe(false)
  releaseCleanup.resolve()
  await expect(start).rejects.toMatchObject({ name: 'AbortError' })
  await stop
  expect(cleanups).toBe(1)
  releaseActivation.resolve()
  await activationReturned.promise
  await Promise.resolve()
  expect(() => host.requireShell()).toThrow(/exactly one Shell/)
}

async function testBoundary() {
  for (const field of ['defineService', 'defineCommand', 'defineEvent', 'defineExtensionPoint', 'bindService']) {
    expect(field in core, 'Core 不规定插件 API：' + field).toBe(false)
  }
  const host = new PluginHost()
  expect(() => add(host, 'INVALID', definePlugin({}))).toThrow(/Invalid plugin ID/)
  add(host, 'valid', definePlugin({}))
  expect(() => add(host, 'valid', definePlugin({}))).toThrow(/already registered/)
  add(host, 'old-protocol', { consumes: {} } as unknown as PluginModule)
  await expect(host.start()).rejects.toThrow(/Unsupported plugin specification field/)

  const libraries = new PluginHost()
  add(libraries, 'library', definePlugin({}))
  await libraries.start()
  expect('commands' in libraries.access).toBe(false)
  expect('extensions' in libraries.access).toBe(false)
  await libraries.stop()
}
