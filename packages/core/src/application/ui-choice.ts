import type { Localization, Translate } from '../localization.ts'
import { createCoreUIElement } from './core-ui-element.ts'
import type { ApplicationUIChoice } from './plugins.ts'

function bindLocalization(localization: Localization, render: (t: Translate) => void): () => void {
  const t = localization.forNamespace('@lite-wiki/core')
  const update = () => render(t)
  update()
  return localization.subscribe(update)
}

export async function chooseApplicationUI(
  targetDocument: Document,
  choices: readonly ApplicationUIChoice[],
  localization: Localization,
  signal: AbortSignal
): Promise<ApplicationUIChoice> {
  signal.throwIfAborted()
  const { element, shadow } = createCoreUIElement(targetDocument, 'lw-ui-choice')
  shadow.innerHTML = `
    <style>
      dialog {
        box-sizing: border-box;
        width: min(30rem, calc(100% - 2rem));
        padding: 1.5rem;
        border: 1px solid GrayText;
        border-radius: 1rem;
        font: 1rem/1.5 system-ui, sans-serif;
        color-scheme: light dark;
        overflow-wrap: anywhere;
      }
      h1 { margin: 0; font-size: 1.25rem; }
      ul { display: grid; gap: .5rem; list-style: none; margin: 0; padding: 0; }
      button { width: 100%; padding: .65rem .75rem; text-align: start; font: inherit; }
    </style>
    <dialog aria-labelledby="title" aria-describedby="hint">
      <h1 id="title"></h1><p id="hint"></p><ul></ul>
    </dialog>
  `
  const dialog = shadow.querySelector('dialog')!
  const title = shadow.querySelector('h1')!
  const hint = shadow.querySelector('p')!
  const list = shadow.querySelector('ul')!

  const { promise, resolve, reject } = Promise.withResolvers<ApplicationUIChoice>()
  for (const choice of choices) {
    const item = targetDocument.createElement('li')
    const button = targetDocument.createElement('button')
    button.type = 'button'
    button.value = choice.pluginId
    button.textContent = choice.pluginId
    item.append(button)
    if (choice.unavailableReason !== undefined) {
      button.disabled = true
      const reason = targetDocument.createElement('small')
      reason.textContent = choice.unavailableReason
      item.append(reason)
    } else {
      button.addEventListener('click', () => resolve(choice))
    }
    list.append(item)
  }
  dialog.addEventListener('cancel', (event) => event.preventDefault())
  element.connect = () =>
    bindLocalization(localization, (t) => {
      title.textContent = t('applicationUIChoiceTitle')
      hint.textContent = t('applicationUIChoiceHint')
    })
  const cancel = () => reject(signal.reason)
  signal.addEventListener('abort', cancel, { once: true })
  try {
    targetDocument.body.append(element)
    // 原生模态框在顶层，不会被插件提供的静态加载遮罩挡住。
    dialog.showModal()
    return await promise
  } finally {
    signal.removeEventListener('abort', cancel)
    element.remove()
  }
}

export function showUIChoiceSaveNotice(
  targetDocument: Document,
  saveHtml: () => void,
  localization: Localization,
  signal: AbortSignal
): () => void {
  signal.throwIfAborted()
  const { element, shadow } = createCoreUIElement(targetDocument, 'lw-ui-choice-save')
  shadow.innerHTML = `
    <style>
      aside {
        position: fixed;
        inset: auto 1rem 1rem auto;
        margin: 0;
        box-sizing: border-box;
        max-width: calc(100vw - 2rem);
        align-items: center;
        gap: .75rem;
        padding: .75rem 1rem;
        border: 1px solid GrayText;
        border-radius: .5rem;
        background: Canvas;
        color: CanvasText;
        color-scheme: light dark;
        font: .875rem/1.4 system-ui, sans-serif;
      }
      aside:popover-open { display: flex; }
      span { min-width: 0; overflow-wrap: anywhere; }
      .actions { display: flex; align-items: stretch; gap: inherit; flex: none; }
      button { white-space: nowrap; }
      #close { min-width: 1.5rem; min-height: 1.5rem; font-size: 1rem; line-height: 1; }
    </style>
    <aside popover="manual">
      <span role="status"></span>
      <div class="actions">
        <button id="save" type="button"></button>
        <button id="close" type="button">×</button>
      </div>
    </aside>
  `
  const notice = shadow.querySelector('aside')!
  const hint = shadow.querySelector('span')!
  const saveButton = shadow.querySelector<HTMLButtonElement>('#save')!
  const closeButton = shadow.querySelector<HTMLButtonElement>('#close')!
  const remove = () => {
    signal.removeEventListener('abort', remove)
    element.remove()
  }
  element.connect = () => {
    const unbind = bindLocalization(localization, (t) => {
      hint.textContent = t('applicationUIChoiceSaveHint')
      saveButton.textContent = t('applicationUIChoiceSave')
      closeButton.setAttribute('aria-label', t('applicationUIChoiceClose'))
    })
    saveButton.addEventListener('click', saveHtml)
    closeButton.addEventListener('click', remove)
    return () => {
      unbind()
      saveButton.removeEventListener('click', saveHtml)
      closeButton.removeEventListener('click', remove)
    }
  }
  signal.addEventListener('abort', remove, { once: true })
  try {
    targetDocument.body.append(element)
    notice.showPopover()
    return remove
  } catch (error) {
    remove()
    throw error
  }
}
