// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { installAttributeStyleMapStub } from '../../../../scripts/lib/dom-stubs.ts'
import { CatalogPane } from './catalog-pane.tsx'

test('the catalog separator resizes by pointer or keyboard within its bounds', () => {
  const host = document.body
  const root = createRoot(host)
  installAttributeStyleMapStub(document)
  const { style } = document.documentElement
  const originalFontSize = style.fontSize
  style.fontSize = '16px'
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

  try {
    act(() =>
      root.render(
        <CatalogPane catalogId="catalog" label="Catalog">
          <aside id="catalog" />
        </CatalogPane>
      )
    )
    const divider = host.querySelector<HTMLDivElement>('[role="separator"]')!
    const value = () => divider.getAttribute('aria-valuenow')
    const capture = vi.fn()
    divider.setPointerCapture = capture
    const pointer = (type: string, clientX: number, pointerId = 1) =>
      act(() => {
        divider.dispatchEvent(new window.PointerEvent(type, { bubbles: true, isPrimary: true, clientX, pointerId }))
      })
    const key = (name: string) =>
      act(() => {
        divider.dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, key: name }))
      })

    expect(value()).toBe('15.5')
    pointer('pointerdown', 240)
    expect(capture).toHaveBeenCalledWith(1)
    pointer('pointermove', 288)
    expect(divider.parentElement?.style.inlineSize).toBe('18.5rem')
    pointer('pointermove', 380, 2)
    expect(value()).toBe('18.5')
    pointer('pointermove', 640)
    expect(value()).toBe(divider.getAttribute('aria-valuemax'))
    pointer('lostpointercapture', 640)
    pointer('pointermove', 0)
    expect(value()).toBe(divider.getAttribute('aria-valuemax'))

    key('Home')
    key('ArrowLeft')
    expect(value()).toBe(divider.getAttribute('aria-valuemin'))
    key('ArrowRight')
    expect(value()).toBe('13')
    key('End')
    expect(value()).toBe(divider.getAttribute('aria-valuemax'))
  } finally {
    act(() => root.unmount())
    vi.unstubAllGlobals()
    style.fontSize = originalFontSize
  }
})
