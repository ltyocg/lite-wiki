import * as core from '@lite-wiki/core'
import { expect, test } from 'vitest'
import { createPluginManifest } from '../../../scripts/lib/plugin-fixtures.ts'
import { assertPluginManifest, definePlugin, PluginHost, type PluginModule } from './plugins.ts'

const add = (host: PluginHost, id: string, module: PluginModule) => host.register(createPluginManifest(id), module)

test('插件生命周期与启动/停止错误处理', testLifecycle)
test('Shell 扩展的挂载与唯一性校验', testShell)
test('启动取消与延迟 dispose', testCancellation)
test('Core 边界与插件注册校验', testBoundary)
test('Plugin Manifest importResolvers 结构校验', testManifestImportRules)

async function testLifecycle() {
  const log: string[] = []
  const host = new PluginHost()
  add(
    host,
    'second',
    definePlugin({
      activate() {
        log.push('second')
        return {
          dispose() {
            log.push('stop-second')
          }
        }
      }
    })
  )
  add(
    host,
    'first',
    definePlugin({
      activate() {
        log.push('first')
        return {
          dispose() {
            log.push('stop-first')
          }
        }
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
  add(
    failed,
    'first',
    definePlugin({
      activate() {
        return {
          dispose() {
            released = true
          }
        }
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
        throw new Error('activation failed')
      }
    })
  )
  await expect(failed.start()).rejects.toThrow(/activation failed/)
  expect(released).toBe(true)
  expect(log.at(-1)).toBe('plugin-handled-abort')
  expect(failed.state).toBe('failed')

  const stops = new PluginHost()
  add(
    stops,
    'first',
    definePlugin({
      activate() {
        return {
          dispose() {
            log.push('continued-cleanup')
          }
        }
      }
    })
  )
  add(
    stops,
    'second',
    definePlugin({
      activate() {
        return {
          dispose() {
            throw new Error('stop error')
          }
        }
      }
    })
  )
  await stops.start()
  await expect(stops.stop()).rejects.toThrow(/stop failed/)
  expect(log.at(-1)).toBe('continued-cleanup')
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

  let invalidDisposed = 0
  const invalid = new PluginHost()
  add(
    invalid,
    'invalid-shell',
    definePlugin({
      activate() {
        return {
          shell: {} as import('@lite-wiki/core').IApplicationShell,
          dispose() {
            invalidDisposed++
          }
        }
      }
    })
  )
  await expect(invalid.start()).rejects.toThrow(/Invalid Application Shell/)
  await invalid.stop()
  expect(invalidDisposed, 'Core 扩展校验失败时仍执行插件返回的有效停止入口').toBe(1)
}

async function testCancellation() {
  let release!: () => void
  let started!: () => void
  let stoppedLate!: () => void
  let disposed = 0
  const lateStopped = new Promise<void>((resolve) => {
    stoppedLate = resolve
  })
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const entered = new Promise<void>((resolve) => {
    started = resolve
  })
  const host = new PluginHost()
  add(
    host,
    'pending',
    definePlugin({
      async activate() {
        started()
        await gate
        return {
          shell: {
            mount() {}
          },
          dispose() {
            disposed++
            stoppedLate()
          }
        }
      }
    })
  )
  const start = host.start()
  await entered
  const stop = host.stop()
  await expect(start).rejects.toMatchObject({ name: 'AbortError' })
  await stop
  release()
  await lateStopped
  expect(disposed).toBe(1)
  expect(() => host.requireShell()).toThrow(/exactly one Shell/)
}

function testManifestImportRules() {
  expect(() => assertPluginManifest(createPluginManifest('plugin-a', { importResolvers: ['documents'] }))).not.toThrow()
  expect(() => assertPluginManifest(createPluginManifest('plugin-a', { importResolvers: [] }))).not.toThrow()
  expect(() =>
    assertPluginManifest(
      createPluginManifest('plugin-a', { importResolvers: 'documents' as unknown as readonly string[] })
    )
  ).toThrow(/Plugin Manifest importResolvers must be an array/)
  expect(() => assertPluginManifest(createPluginManifest('plugin-a', { importResolvers: [''] }))).toThrow(
    /Invalid Plugin Manifest import resolver/
  )
  expect(() =>
    assertPluginManifest(createPluginManifest('plugin-a', { importResolvers: [123 as unknown as string] }))
  ).toThrow(/Invalid Plugin Manifest import resolver/)
  expect(() =>
    assertPluginManifest(createPluginManifest('plugin-a', { importResolvers: ['documents', 'documents'] }))
  ).toThrow(/Duplicate Plugin Manifest import resolver/)
}

async function testBoundary() {
  for (const field of ['defineService', 'defineCommand', 'defineEvent', 'defineExtensionPoint', 'bindService']) {
    expect(field in core, 'Core 不规定插件 API：' + field).toBe(false)
  }
  const host = new PluginHost()
  expect(() => add(host, 'INVALID', definePlugin({}))).toThrow(/Invalid plugin ID/)
  add(host, 'valid', definePlugin({}))
  expect(() => add(host, 'valid', definePlugin({}))).toThrow(/already registered/)
  expect(() => add(host, 'old-protocol', { consumes: {} } as unknown as PluginModule)).toThrow(
    /Unsupported plugin specification field/
  )

  const libraries = new PluginHost()
  add(libraries, 'library', definePlugin({}))
  await libraries.start()
  expect('commands' in libraries.access).toBe(false)
  expect('extensions' in libraries.access).toBe(false)
  await libraries.stop()
}
