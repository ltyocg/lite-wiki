// @vitest-environment jsdom

import { type ApplicationUIContext, localization, ResourceStore } from '@lite-wiki/core'
import { documentsBundle } from '@lite-wiki/wiki-domain/helpers'
import { expect, test } from 'vitest'
import { installAdoptedStyleSheetsStub } from '../../../scripts/lib/dom-stubs.ts'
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
  const i18n = localization.createInstance()
  await i18n.init({ lng: 'en' })
  const controller = new AbortController()
  installAdoptedStyleSheetsStub(document)
  try {
    ui.mount({
      application: { resourceStore: resources, localization: i18n },
      signal: controller.signal,
      state: {}
    } as ApplicationUIContext)
    const body = document.querySelector('.lw-tiddly-tiddler-body')!
    expect(body.textContent).toBe(source)
    expect(body.querySelector('pre, code, b, a')).toBeNull()
  } finally {
    controller.abort()
    Reflect.deleteProperty(document, 'adoptedStyleSheets')
  }
})
