export type Translate = (key: string) => string

/** 承载解锁框的宿主元素；`dialog` 不能直接挂 Shadow DOM。 */
export const lockScreenTag = 'lite-wiki-encryption-lock'

export type LockScreen = {
  /** 等待用户提交口令；每次调用重新启用表单并清空输入。 */
  read(): Promise<string>
  /** 口令错误：显示提示，提示保留到下一次提交。 */
  reject(): void
  /** 关闭解锁框；未完成的等待随激活信号一起结束。 */
  close(): void
}

/** 覆盖整个页面的解锁框；原生模态框位于顶层，不会被加载遮罩挡住，也不能被 Esc 关闭。 */
export function createLockScreen(targetDocument: Document, t: Translate, signal: AbortSignal): LockScreen {
  const view = targetDocument.defaultView
  if (!view) throw new Error('The lock screen requires a document with a window.')
  // 注册表随窗口保留；宿主只提供 Shadow DOM，没有生命周期。
  if (!view.customElements.get(lockScreenTag))
    view.customElements.define(lockScreenTag, class extends view.HTMLElement {})
  const host = targetDocument.createElement(lockScreenTag)
  const shadow = host.attachShadow({ mode: 'open' })
  const dialog = targetDocument.createElement('dialog')
  const style = targetDocument.createElement('style')
  // language=css
  style.textContent = `
:host {
  color-scheme: light dark;
  display: block;
}

dialog {
  width: 100vw;
  height: 100vh;
  max-width: none;
  max-height: none;
  margin: 0;
  padding: 0;
  border: 0;
  background: light-dark(#f8fafc, #111827);
  color: light-dark(#0f172a, #e2e8f0);
  font: 1rem/1.5 system-ui, sans-serif;
  display: grid;
  place-items: center;
}

dialog:not([open]) {
  display: none;
}

form {
  box-sizing: border-box;
  width: min(24rem, 100% - 2rem);
  display: grid;
  gap: 1rem;
  padding: 2rem;
  border: 1px solid light-dark(#cbd5e1, #334155);
  border-radius: 1rem;
  background: light-dark(#ffffff, #1f2937);
}

h1,
p {
  margin: 0;
}

h1 {
  font-size: 1.25rem;
}

label {
  display: grid;
  gap: 0.25rem;
}

input {
  box-sizing: border-box;
  width: 100%;
  padding: 0.5rem 0.75rem;
  border: 1px solid light-dark(#94a3b8, #475569);
  border-radius: 0.5rem;
  background: light-dark(#ffffff, #111827);
  color: inherit;
  font: inherit;
}

input:focus-visible,
button:focus-visible {
  outline: 2px solid light-dark(#2563eb, #93c5fd);
  outline-offset: 2px;
}

[role='alert'] {
  color: light-dark(#b91c1c, #fca5a5);
}

[role='alert']:empty {
  display: none;
}

button {
  padding: 0.625rem 0.75rem;
  border: 0;
  border-radius: 0.5rem;
  background: light-dark(#1d4ed8, #93c5fd);
  color: light-dark(#ffffff, #0f172a);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

button:disabled {
  cursor: progress;
  opacity: 0.6;
}
`.trim()
  const form = targetDocument.createElement('form')
  const title = targetDocument.createElement('h1')
  title.id = 'title'
  title.textContent = t('lockTitle')
  dialog.setAttribute('aria-labelledby', title.id)
  const hint = targetDocument.createElement('p')
  hint.textContent = t('lockHint')
  const label = targetDocument.createElement('label')
  label.textContent = t('passwordLabel')
  const input = targetDocument.createElement('input')
  input.type = 'password'
  input.autocomplete = 'off'
  input.required = true
  label.append(input)
  const error = targetDocument.createElement('p')
  error.setAttribute('role', 'alert')
  const button = targetDocument.createElement('button')
  button.type = 'submit'
  button.textContent = t('unlock')
  form.append(title, hint, label, error, button)
  dialog.append(form)
  shadow.append(style, dialog)

  let pending: { resolve(password: string): void; reject(reason: unknown): void } | undefined
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    // 没有等待方时保持表单禁用，提交只来自当前的等待。
    if (!pending) return
    // 新一轮提交清除上一轮的错误提示。
    error.textContent = ''
    button.textContent = t('unlocking')
    button.disabled = true
    const { resolve } = pending
    pending = undefined
    resolve(input.value)
  })
  // 解锁框不能被 Esc 关闭。
  dialog.addEventListener('cancel', (event) => event.preventDefault())

  signal.throwIfAborted()
  targetDocument.body.append(host)
  try {
    dialog.showModal()
  } catch (failure) {
    host.remove()
    throw failure
  }
  const abort = () => {
    pending?.reject(signal.reason)
    pending = undefined
    host.remove()
  }
  signal.addEventListener('abort', abort, { once: true })

  return {
    read() {
      signal.throwIfAborted()
      button.textContent = t('unlock')
      button.disabled = false
      input.value = ''
      input.focus()
      return new Promise<string>((resolve, reject) => {
        pending = { resolve, reject }
      })
    },
    reject() {
      error.textContent = t('wrongPassword')
    },
    close() {
      signal.removeEventListener('abort', abort)
      pending?.reject(new DOMException('Lock screen closed.', 'AbortError'))
      pending = undefined
      host.remove()
    }
  }
}
