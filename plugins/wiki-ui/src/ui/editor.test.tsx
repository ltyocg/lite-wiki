// @vitest-environment jsdom

import { type ApplicationHost, localization, ResourceStore } from '@lite-wiki/core'
import { ApplicationHostContext } from '@lite-wiki/react/hooks'
import { readWikiContent } from '@lite-wiki/wiki-domain/helpers'
import { act, type ReactNode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import type { PageDraft } from './content.ts'
import { Editor } from './editor.tsx'
import type { LoadPage } from './preview.ts'

async function mountEditor(load: LoadPage) {
  const resourceStore = new ResourceStore([])
  const wiki = readWikiContent(resourceStore)
  const i18n = localization.createInstance()
  const t = await i18n.init({ lng: 'en' })
  const application = { resourceStore } as ApplicationHost
  const host = document.body
  const root = createRoot(host, { onCaughtError: vi.fn() })

  function DraftEditor() {
    const [draft, setDraft] = useState<PageDraft>({
      title: 'Preview',
      contentType: 'text/markdown',
      source: '# 初始草稿',
      parentId: null,
      previewSource: ''
    })
    return (
      <Editor
        page={null}
        draft={draft}
        wiki={wiki}
        load={load}
        onDraftChange={setDraft}
        save={vi.fn()}
        remove={vi.fn()}
        t={t}
      />
    )
  }

  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const unmount = () => {
    act(() => root.unmount())
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
  try {
    await act(async () => {
      root.render(
        <ApplicationHostContext value={application}>
          <DraftEditor />
        </ApplicationHostContext>
      )
    })
    const preview = host.querySelector('section[aria-label="preview"]')!
    const textarea = host.querySelector('textarea')!
    const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    const editSource = async (source: string) => {
      await act(async () => {
        setValue.call(textarea, source)
        textarea.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => vi.advanceTimersByTimeAsync(200))
    }
    return { preview, editSource, unmount }
  } catch (error) {
    unmount()
    throw error
  }
}

test('编辑时保留已显示的预览，只用最新的编译结果替换', async () => {
  const first = Promise.withResolvers<ReactNode>()
  const superseded = Promise.withResolvers<ReactNode>()
  const latest = Promise.withResolvers<ReactNode>()
  const load = vi
    .fn<LoadPage>()
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(superseded.promise)
    .mockReturnValueOnce(latest.promise)
  const { preview, editSource, unmount } = await mountEditor(load)
  try {
    expect(preview.querySelector('[role="status"]')?.textContent).toBe('loading')
    await act(async () => first.resolve(<h1>初始正文</h1>))
    const previous = preview.querySelector('h1')!
    expect(previous.textContent).toBe('初始正文')

    await editSource('# 中间草稿')
    expect(load.mock.lastCall?.[0].source).toBe('# 中间草稿')
    expect(preview.querySelector('h1')).toBe(previous)
    expect(preview.querySelector('[role="status"]')).toBeNull()
    expect(load.mock.calls[0]?.[2].aborted).toBe(false)

    await editSource('# 最新草稿')
    expect(load.mock.lastCall?.[0].source).toBe('# 最新草稿')
    expect(load.mock.calls[1]?.[2].aborted).toBe(true)
    await act(async () => superseded.resolve(<h1>过期正文</h1>))
    expect(preview.querySelector('h1')).toBe(previous)

    await act(async () => latest.resolve(<h1>最新正文</h1>))
    expect(preview.querySelector('h1')?.textContent).toBe('最新正文')
    expect(load.mock.calls[0]?.[2].aborted).toBe(true)
    expect(load.mock.calls[2]?.[2].aborted).toBe(false)

    await editSource('   ')
    expect(preview.textContent).toBe('')
    expect(load).toHaveBeenCalledTimes(3)
    expect(load.mock.calls[2]?.[2].aborted).toBe(true)
  } finally {
    unmount()
  }
})

test('编辑后可以从同一篇草稿的渲染错误恢复', async () => {
  function Broken(): never {
    throw new Error('预览渲染失败')
  }

  const fixed = Promise.withResolvers<ReactNode>()
  const load = vi
    .fn<LoadPage>()
    .mockResolvedValueOnce(<Broken />)
    .mockReturnValueOnce(fixed.promise)
  const { preview, editSource, unmount } = await mountEditor(load)
  try {
    expect(preview.querySelector('[role="alert"]')?.textContent).toContain('预览渲染失败')
    await editSource('# 已修复')
    expect(preview.querySelector('[role="status"]')).toBeNull()
    await act(async () => fixed.resolve(<h1>已修复的正文</h1>))
    expect(preview.querySelector('[role="alert"]')).toBeNull()
    expect(preview.querySelector('h1')?.textContent).toBe('已修复的正文')
  } finally {
    unmount()
  }
})
