// @vitest-environment jsdom

import { afterEach, expect, test, vi } from 'vitest'
import { createLockScreen, lockScreenTag } from './lock-screen.ts'

const messages: Record<string, string> = {
  lockTitle: '已加密',
  lockHint: '请输入密码',
  passwordLabel: '密码',
  unlock: '解锁',
  unlocking: '解锁中',
  wrongPassword: '密码错误'
}
const t = (key: string) => messages[key] ?? key

const submit = (password: string) => {
  const form = document.querySelector(lockScreenTag)!.shadowRoot!.querySelector('form')!
  form.querySelector<HTMLInputElement>('input')!.value = password
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
}

test.beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true
  }
})

afterEach(() => document.body.replaceChildren())

test('提交口令后完成等待，口令错误时提示并等待重新输入', async () => {
  const controller = new AbortController()
  const lock = createLockScreen(document, t, controller.signal)
  const shadow = document.querySelector(lockScreenTag)!.shadowRoot!
  expect(shadow.querySelector('dialog')?.open).toBe(true)
  expect(shadow.querySelector('h1')?.textContent).toBe('已加密')
  expect(shadow.querySelector('label')?.textContent).toBe('密码')
  expect(shadow.querySelector('input')).toMatchObject({ type: 'password', required: true })

  const first = lock.read()
  submit('错误口令')
  await expect(first).resolves.toBe('错误口令')
  expect(shadow.querySelector('button')?.disabled).toBe(true)

  lock.reject()
  expect(shadow.querySelector('[role="alert"]')?.textContent).toBe('密码错误')
  const second = lock.read()
  expect(shadow.querySelector('[role="alert"]')?.textContent, '错误提示保留到下一次提交').toBe('密码错误')
  expect(shadow.querySelector('button')?.disabled).toBe(false)
  submit('正确口令')
  expect(shadow.querySelector('[role="alert"]')?.textContent).toBe('')
  await expect(second).resolves.toBe('正确口令')
})

test('Esc 不能关闭解锁框，关闭后移除节点', () => {
  const controller = new AbortController()
  const lock = createLockScreen(document, t, controller.signal)
  const dialog = document.querySelector(lockScreenTag)!.shadowRoot!.querySelector('dialog')!
  const cancel = new Event('cancel', { bubbles: true, cancelable: true })
  dialog.dispatchEvent(cancel)
  expect(cancel.defaultPrevented).toBe(true)
  expect(dialog.isConnected).toBe(true)

  lock.close()
  expect(document.querySelector(lockScreenTag)).toBeNull()
})

test('激活信号中止时结束等待并移除解锁框', async () => {
  const controller = new AbortController()
  const lock = createLockScreen(document, t, controller.signal)
  const waiting = lock.read()
  controller.abort()
  await expect(waiting).rejects.toMatchObject({ name: 'AbortError' })
  expect(document.querySelector(lockScreenTag)).toBeNull()
  expect(() => lock.read()).toThrow(expect.objectContaining({ name: 'AbortError' }))
})

test('没有等待方时忽略提交', () => {
  const controller = new AbortController()
  const lock = createLockScreen(document, t, controller.signal)
  const button = document.querySelector(lockScreenTag)!.shadowRoot!.querySelector('button')!
  expect(() => submit('口令')).not.toThrow()
  expect(button.textContent).toBe('解锁')
  lock.close()
})

test('showModal 失败时不留下解锁框', () => {
  vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(() => {
    throw new Error('not supported')
  })
  expect(() => createLockScreen(document, t, new AbortController().signal)).toThrow('not supported')
  expect(document.querySelector(lockScreenTag)).toBeNull()
})
