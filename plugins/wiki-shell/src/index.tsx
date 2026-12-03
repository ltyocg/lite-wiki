import { adoptStyleSheet, definePlugin } from '@lite-wiki/core'
import { ApplicationHostContext } from '@lite-wiki/react/hooks'
import { createRoot } from 'react-dom/client'
import { createPageLoader } from './preview.ts'
import styles from './shell.module.css'
import { Shell } from './shell.tsx'
import variables from './variables.css' with { type: 'css' }

export default definePlugin({
  activate() {
    return {
      shell: {
        mount(context) {
          const { application, signal, state } = context
          signal.throwIfAborted()

          const node = application.document.createElement('div')
          node.classList.add(styles.root)
          node.dataset.wikiShell = ''
          application.document.body.append(node)
          adoptStyleSheet(application.document, variables, signal)
          const root = createRoot(node)
          signal.addEventListener(
            'abort',
            () => {
              root.unmount()
              node.remove()
            },
            { once: true }
          )
          root.render(
            <ApplicationHostContext value={application}>
              <Shell
                load={createPageLoader(application, signal)}
                initialPending={state.exportPending === true}
                onPendingChange={(pending) => {
                  state.exportPending = pending
                }}
              />
            </ApplicationHostContext>
          )
        }
      }
    }
  }
})
