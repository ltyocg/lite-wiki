// @vitest-environment jsdom

import { type Resource, ResourceStore } from '@lite-wiki/core'
import { documentsBundle } from '@lite-wiki/wiki-domain/helpers'
import { expect, test, vi } from 'vitest'
import { installAdoptedStyleSheetsStub } from '../../../scripts/lib/dom-stubs.ts'
import { fixtureApplicationHost, fixtureLocalization } from '../../../scripts/lib/localization-fixtures.ts'
import ui from './ui.ts'

test('TXT 按普通正文显示，不解析其中的标记', async () => {
  const source = '# 标题\n  <b>原文</b> & [链接](首页)\n\t最后一行  '
  const resources = new ResourceStore([
    {
      ...documentsBundle,
      entries: [
        {
          id: 'plain-text',
          content: { mimeType: 'text/plain', data: source },
          fields: {
            resourceType: 'document',
            contentType: 'text/plain',
            parentId: null,
            slug: 'plain',
            title: '纯文本'
          },
          createdAt: '',
          updatedAt: ''
        }
      ]
    }
  ])
  const i18n = fixtureLocalization()
  const controller = new AbortController()
  installAdoptedStyleSheetsStub(document)
  try {
    ui.mount({
      application: fixtureApplicationHost({ document, resourceStore: resources, localization: i18n }),
      host: { listPlugins: () => [] },
      lifetimeSignal: controller.signal,
      signal: controller.signal,
      state: {}
    })
    const body = document.querySelector('.lw-tiddly-tiddler-body')!
    expect(body.textContent).toBe(source)
    expect(body.querySelector('pre, code, b, a')).toBeNull()
  } finally {
    controller.abort()
    Reflect.deleteProperty(document, 'adoptedStyleSheets')
  }
})

test('文档列表随 Bundle 更新，改名保留打开状态，搜索和无关资源变化不重读', async () => {
  const tiddler = (id: string, title: string, source: string, mimeType = 'text/plain'): Resource => ({
    id,
    content: { mimeType, data: source },
    fields: { resourceType: 'document', parentId: null, slug: title, title }
  })
  const first = tiddler('first', 'First', 'marker old')
  const anotherMatch = tiddler('middle', 'Middle', 'marker also matches')
  const hidden = tiddler('hidden', 'Hidden', 'unrelated')
  const resources = new ResourceStore([{ ...documentsBundle, entries: [first, anotherMatch, hidden] }])
  const i18n = fixtureLocalization()
  const controller = new AbortController()
  const readBundle = vi.spyOn(resources, 'getBundle')
  const openTitles = () => Array.from(document.querySelectorAll('.lw-tiddly-tiddler-title'), (el) => el.textContent)
  const links = () => Array.from(document.querySelectorAll('.lw-tiddly-tiddler-link > span'), (el) => el.textContent)
  installAdoptedStyleSheetsStub(document)
  try {
    ui.mount({
      application: fixtureApplicationHost({ document, resourceStore: resources, localization: i18n }),
      host: { listPlugins: () => [] },
      lifetimeSignal: controller.signal,
      signal: controller.signal,
      state: {}
    })
    expect(openTitles()).toEqual(['First'])
    readBundle.mockClear()

    const search = document.querySelector<HTMLInputElement>('.lw-tiddly-search')!
    search.value = 'marker'
    search.dispatchEvent(new Event('input'))
    resources.writeResource('asset', { content: { mimeType: 'text/plain', data: 'asset' }, fields: {} })
    expect(readBundle).not.toHaveBeenCalled()
    expect(links()).toEqual(['First', 'Middle'])

    const renamed = tiddler(first.id, 'Renamed', '# marker updated', 'text/markdown')
    resources.writeResource(first.id, renamed)
    expect(openTitles()).toEqual(['Renamed'])
    expect(links()).toEqual(['Middle', 'Renamed'])
    expect(document.querySelector('[data-tiddler-path="Renamed"] .lw-tiddly-tiddler-body h1')?.textContent).toBe(
      'marker updated'
    )

    const added = tiddler('new', 'New', 'marker new')
    resources.writeBundle(documentsBundle.id, { ...documentsBundle, entries: [added, hidden] })
    expect(links()).toEqual(['New'])
    expect(openTitles()).toEqual(['New'])
    expect(search.value).toBe('marker')

    // 全部折叠应真正清空 Story River，而不是自动重开第一条；危险链接协议不得保留 href。
    search.value = ''
    search.dispatchEvent(new Event('input'))
    resources.writeBundle(documentsBundle.id, {
      ...documentsBundle,
      entries: [tiddler('xss', 'XSS', '[danger](javascript:alert(1))', 'text/markdown')]
    })
    expect(document.querySelector('.lw-tiddly-tiddler-body a')).toBeNull()
    expect(document.querySelector('.lw-tiddly-tiddler-body')?.textContent).toContain('danger')
    document.querySelector<HTMLButtonElement>('.lw-tiddly-story-header .lw-tiddly-action-button')!.click()
    expect(openTitles()).toEqual([])
    expect(document.querySelector('.lw-tiddly-tiddler-link')?.getAttribute('data-active')).toBe('false')
  } finally {
    readBundle.mockRestore()
    controller.abort()
    Reflect.deleteProperty(document, 'adoptedStyleSheets')
  }
})
