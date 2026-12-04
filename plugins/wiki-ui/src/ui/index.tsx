import { adoptStyleSheet, defineApplicationUI } from '@lite-wiki/core'
import { ApplicationHostContext } from '@lite-wiki/react/hooks'
import { createRoot } from 'react-dom/client'
import { createPageLoader } from './preview.ts'
import variables from './variables.css' with { type: 'css' }
import styles from './wiki-ui.module.css'
import { WikiUI } from './wiki-ui.tsx'

export default defineApplicationUI({
  mount({ application, signal, state }) {
    const container = application.document.createElement('div')
    container.classList.add(styles.root)
    container.dataset.wikiUi = ''
    application.document.body.append(container)
    adoptStyleSheet(application.document, variables, signal)
    const root = createRoot(container)
    signal.addEventListener(
      'abort',
      () => {
        root.unmount()
        container.remove()
      },
      { once: true }
    )
    root.render(
      <ApplicationHostContext value={application}>
        <WikiUI
          load={createPageLoader(application, signal)}
          initialPending={state.exportPending === true}
          onPendingChange={(pending) => {
            state.exportPending = pending
          }}
        />
      </ApplicationHostContext>
    )
  }
})
