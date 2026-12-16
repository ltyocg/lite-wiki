// @vitest-environment jsdom

import { expect, test, vi } from 'vitest'
import { installPopoverStub } from '../../../../scripts/lib/dom-stubs.ts'
import { fixtureLocalization } from '../../../../scripts/lib/localization-fixtures.ts'
import { showUIChoiceSaveNotice } from './ui-choice.ts'

test('关闭主界面保存提示只移除组件，不触发保存', () => {
  const controller = new AbortController()
  const save = vi.fn()
  const localization = fixtureLocalization()
  const prototype = window.HTMLElement.prototype
  const originalShowPopover = Object.getOwnPropertyDescriptor(prototype, 'showPopover')
  try {
    installPopoverStub(document)
    showUIChoiceSaveNotice(document, save, localization, controller.signal)
    const shadow = document.querySelector('lw-ui-choice-save')!.shadowRoot!
    shadow.querySelector<HTMLButtonElement>('#close')!.click()
    expect(document.querySelector('lw-ui-choice-save')).toBeNull()
    expect(controller.signal.aborted).toBe(false)
    expect(save).not.toHaveBeenCalled()
    expect(localization.listenerCount()).toBe(0)

    shadow.querySelector<HTMLButtonElement>('#save')!.click()
    expect(save).not.toHaveBeenCalled()
  } finally {
    controller.abort()
    if (originalShowPopover) Object.defineProperty(prototype, 'showPopover', originalShowPopover)
    else Reflect.deleteProperty(prototype, 'showPopover')
  }
})
