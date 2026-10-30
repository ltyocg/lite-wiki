import { definePlugin, PluginHost, type PluginModule } from '@lite-wiki/core'
import * as core from '@lite-wiki/core'
import assert from 'node:assert/strict'
import { createPluginManifest } from './lib/plugin-fixtures.ts'

const add = (host: PluginHost, id: string, module: PluginModule) => host.register(createPluginManifest(id), module)

await testLifecycle()
await testShell()
await testCancellation()
await testBoundary()
console.log('Core 插件身份、Shell 扩展、生命周期、并发和取消测试通过。')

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
          },
        }
      },
    }),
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
          },
        }
      },
    }),
  )
  const first = host.start()
  assert.equal(first, host.start())
  await first
  assert.deepEqual(log, ['first', 'second'])
  await host.stop()
  assert.deepEqual(log, ['first', 'second', 'stop-second', 'stop-first'])
  await assert.rejects(host.start(), /Cannot start/)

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
          },
        }
      },
    }),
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
          { once: true },
        )
        throw new Error('activation failed')
      },
    }),
  )
  await assert.rejects(failed.start(), /activation failed/)
  assert.equal(released, true)
  assert.equal(log.at(-1), 'plugin-handled-abort')
  assert.equal(failed.state, 'failed')

  const stops = new PluginHost()
  add(
    stops,
    'first',
    definePlugin({
      activate() {
        return {
          dispose() {
            log.push('continued-cleanup')
          },
        }
      },
    }),
  )
  add(
    stops,
    'second',
    definePlugin({
      activate() {
        return {
          dispose() {
            throw new Error('stop error')
          },
        }
      },
    }),
  )
  await stops.start()
  await assert.rejects(stops.stop(), /stop failed/)
  assert.equal(log.at(-1), 'continued-cleanup')
  assert.equal(stops.state, 'stopped')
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
            },
          },
        }
      },
    }),
  )
  await host.start()
  const shell = host.requireShell()
  assert.equal(shell.pluginId, 'shell')
  await shell.shell.mount({} as Parameters<typeof shell.shell.mount>[0])
  assert.equal(mounted, true)
  await host.stop()
  assert.throws(() => host.requireShell(), /exactly one Shell/)

  const missing = new PluginHost({ requireShell: true })
  add(missing, 'library', definePlugin({}))
  await assert.rejects(missing.start(), /exactly one Shell/)

  const duplicate = new PluginHost({ requireShell: true })
  for (const id of ['one', 'two'])
    add(
      duplicate,
      id,
      definePlugin({
        activate() {
          return {
            shell: {
              mount() {
              },
            },
          }
        },
      }),
    )
  await assert.rejects(duplicate.start(), /exactly one Shell/)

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
          },
        }
      },
    }),
  )
  await assert.rejects(invalid.start(), /Invalid Application Shell/)
  await invalid.stop()
  assert.equal(invalidDisposed, 1, 'Core 扩展校验失败时仍执行插件返回的有效停止入口')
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
            mount() {
            },
          },
          dispose() {
            disposed++
            stoppedLate()
          },
        }
      },
    }),
  )
  const start = host.start()
  await entered
  const stop = host.stop()
  await assert.rejects(start, (error) => error instanceof Error && error.name === 'AbortError')
  await stop
  release()
  await lateStopped
  assert.equal(disposed, 1)
  assert.throws(() => host.requireShell(), /exactly one Shell/)
}

async function testBoundary() {
  for (const field of ['defineService', 'defineCommand', 'defineEvent', 'defineExtensionPoint', 'bindService']) {
    assert.equal(field in core, false, 'Core 不规定插件 API：' + field)
  }
  const host = new PluginHost()
  assert.throws(() => add(host, 'INVALID', definePlugin({})), /Invalid plugin ID/)
  add(host, 'valid', definePlugin({}))
  assert.throws(() => add(host, 'valid', definePlugin({})), /already registered/)
  assert.throws(
    () => add(host, 'old-protocol', { consumes: {} } as unknown as PluginModule),
    /Unsupported plugin specification field/,
  )

  const libraries = new PluginHost()
  add(libraries, 'library', definePlugin({}))
  await libraries.start()
  assert.equal('commands' in libraries.access, false)
  assert.equal('extensions' in libraries.access, false)
  await libraries.stop()
}
