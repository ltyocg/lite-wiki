// @vitest-environment jsdom

import { expect, test } from 'vitest'
import { installAdoptedStyleSheetsStub } from '../../../../scripts/lib/dom-stubs.ts'
import { adoptStyleSheet } from './styles.ts'

test('样式表由首次挂载的信号移除，重复挂载不会重复登记', () => {
  installAdoptedStyleSheetsStub(document)
  const owner = new AbortController()
  const duplicate = new AbortController()
  try {
    const sheet = new CSSStyleSheet()
    adoptStyleSheet(document, sheet, owner.signal)
    adoptStyleSheet(document, sheet, duplicate.signal)
    duplicate.abort()
    expect(document.adoptedStyleSheets).toStrictEqual([sheet])

    owner.abort()
    expect(document.adoptedStyleSheets).toStrictEqual([])

    adoptStyleSheet(document, sheet, owner.signal)
    expect(document.adoptedStyleSheets, '已中止的 signal 不再挂载').toStrictEqual([])
  } finally {
    owner.abort()
    duplicate.abort()
    Reflect.deleteProperty(document, 'adoptedStyleSheets')
  }
})
