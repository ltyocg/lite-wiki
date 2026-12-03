// @vitest-environment jsdom

import {
  type ApplicationHost,
  localization,
  type Resource,
  type ResourceListener,
  ResourceStore,
  type StoreReader
} from '@lite-wiki/core'
import { act, useLayoutEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import {
  ApplicationHostContext,
  useApplicationHost,
  useResourceChanges,
  useResourceSnapshot,
  useTranslation
} from './hooks.ts'

function resource(id: string, data: string): Resource {
  return { id, content: { mimeType: 'text/plain', data }, fields: {} }
}

async function withRoot(run: (root: Root, host: HTMLElement) => void | Promise<void>) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  try {
    await run(root, host)
  } finally {
    act(() => root.unmount())
    vi.unstubAllGlobals()
    host.remove()
  }
}

function HostView() {
  const { resourceStore } = useApplicationHost()
  return <output>{resourceStore.getResource('fixture')?.content.data}</output>
}

test('深层组件读取最近的应用宿主，不需要逐层传递 props', () => {
  const outer = { resourceStore: new ResourceStore([resource('fixture', 'outer')]) } as ApplicationHost
  const inner = { resourceStore: new ResourceStore([resource('fixture', 'inner')]) } as ApplicationHost

  expect(
    renderToStaticMarkup(
      <ApplicationHostContext value={outer}>
        <section>
          <HostView/>
          <ApplicationHostContext value={inner}>
            <HostView/>
          </ApplicationHostContext>
        </section>
      </ApplicationHostContext>
    )
  ).toBe('<section><output>outer</output><output>inner</output></section>')
})

test('缺少应用宿主 Provider 时明确报错', () => {
  expect(() => renderToStaticMarkup(<HostView/>)).toThrow(
    'useApplicationHost must be used within an ApplicationHostContext provider.'
  )
})

test('资源快照随 Bundle 顺序更新，重渲染复用结果，切换 Store 清理订阅', () => {
  const bundle = { id: 'workspace', bundleType: 'generic', entries: [resource('a', 'A'), resource('b', 'B')] }
  const store = new ResourceStore([bundle])
  const other = new ResourceStore([{ ...bundle, entries: [resource('c', 'C')] }])
  const subscribe = vi.spyOn(store, 'subscribe')
  const read = vi.fn((store: StoreReader) => store.getBundle(bundle.id)?.entries ?? [])

  function View({ store, label }: { store: ResourceStore; label: string }) {
    const entries = useResourceSnapshot(store, read)
    return <output>{`${label}: ${entries.map(({ content }) => content.data).join(',')}`}</output>
  }

  return withRoot((root, host) => {
    act(() => root.render(<View store={store} label="old"/>))
    expect(host.textContent).toBe('old: A,B')
    act(() => root.render(<View store={store} label="new"/>))
    expect(host.textContent).toBe('new: A,B')
    expect(read).toHaveBeenCalledTimes(1)

    act(() => {
      store.writeResource('a', resource('a', 'A2'))
      store.writeBundle(bundle.id, { ...bundle, entries: [bundle.entries[1], store.getResource('a')!] })
    })
    expect(host.textContent).toBe('new: B,A2')
    expect(read).toHaveBeenCalledTimes(2)

    act(() => root.render(<View store={other} label="new"/>))
    expect(host.textContent).toBe('new: C')
    expect(subscribe.mock.calls[0][1]?.signal?.aborted).toBe(true)
    act(() => {
      other.writeResource('c', resource('c', 'C2'))
    })
    expect(host.textContent).toBe('new: C2')
  })
})

test('资源快照不会错过首次渲染与订阅之间的写入', () => {
  const store = new ResourceStore([resource('page', 'before')])
  const read = (store: StoreReader) => store.getResource('page')

  function View() {
    const page = useResourceSnapshot(store, read)
    useLayoutEffect(() => {
      store.writeResource('page', resource('page', 'after'))
    }, [])
    return <output>{page?.content.data}</output>
  }

  return withRoot((root, host) => {
    act(() => root.render(<View/>))
    expect(host.textContent).toBe('after')
  })
})

test('资源事件使用最新回调，不重建订阅，卸载后不再通知', async () => {
  const store = new ResourceStore([])
  const subscribe = vi.spyOn(store, 'subscribe')
  const before = vi.fn<ResourceListener>()
  const after = vi.fn<ResourceListener>()
  const entry = resource('page', 'first')

  function Subscription({ listener }: { listener: ResourceListener }) {
    useResourceChanges(store, listener)
    return null
  }

  await withRoot((root) => {
    act(() => root.render(<Subscription listener={before}/>))
    store.writeBundle('workspace', { bundleType: 'generic', entries: [entry] })
    expect(before).toHaveBeenCalledExactlyOnceWith({ changes: [{ id: 'page', next: entry }], bundleIds: ['workspace'] })

    act(() => root.render(<Subscription listener={after}/>))
    store.writeResource('page', resource('page', 'second'))
    expect(before).toHaveBeenCalledTimes(1)
    expect(after).toHaveBeenCalledTimes(1)
    expect(subscribe).toHaveBeenCalledTimes(1)
  })

  expect(subscribe.mock.calls[0][1]?.signal?.aborted).toBe(true)
  store.writeResource('page', resource('page', 'third'))
  expect(after).toHaveBeenCalledTimes(1)
})

test('翻译跟随语言、命名空间和宿主实例更新', async () => {
  const i18n = localization.createInstance()
  await i18n.init({
    lng: 'en',
    resources: {
      en: { first: { label: 'English' } },
      'zh-CN': { first: { label: '简体中文' }, second: { label: '另一个命名空间' } }
    }
  })
  const on = vi.spyOn(i18n, 'on')
  const off = vi.spyOn(i18n, 'off')
  const other = i18n.cloneInstance({ lng: 'zh-CN' })
  const otherOn = vi.spyOn(other, 'on')
  const otherOff = vi.spyOn(other, 'off')

  function View({ instance, namespace }: { instance: ApplicationHost['localization']; namespace: string }) {
    const { language, t } = useTranslation(instance, namespace)
    return <output>{`${language}: ${t('label')}`}</output>
  }

  await withRoot(async (root, host) => {
    act(() => root.render(<View instance={i18n} namespace="first"/>))
    expect(host.textContent).toBe('en: English')

    await act(() => i18n.changeLanguage('zh-CN'))
    expect(host.textContent).toBe('zh-CN: 简体中文')

    act(() => root.render(<View instance={i18n} namespace="second"/>))
    expect(host.textContent).toBe('zh-CN: 另一个命名空间')
    expect(on).toHaveBeenCalledTimes(1)

    act(() => root.render(<View instance={other} namespace="first"/>))
    expect(host.textContent).toBe('zh-CN: 简体中文')
    expect(off).toHaveBeenCalledExactlyOnceWith('languageChanged', on.mock.calls[0][1])

    await act(() => other.changeLanguage('en'))
    expect(host.textContent).toBe('en: English')
  })

  expect(otherOff).toHaveBeenCalledExactlyOnceWith('languageChanged', otherOn.mock.calls[0][1])
})
