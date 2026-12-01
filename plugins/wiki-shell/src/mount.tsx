import { adoptStyleSheet, type ApplicationShellContext } from '@lite-wiki/core'
import { ApplicationHostContext } from '@lite-wiki/react/hooks'
import { createRoot } from 'react-dom/client'
import { createPageLoader } from './preview.ts'
import styles from './shell.module.css'
import { Shell } from './shell.tsx'
import variables from './variables.css' with { type: 'css' }

export function mount(context: ApplicationShellContext) {
  const { application, signal, lifecycle } = context
  signal.throwIfAborted()
  const node = application.document.createElement('div')
  node.classList.add(styles.root)
  node.dataset.wikiShell = ''
  application.document.body.append(node)
  adoptStyleSheet(application.document, variables, signal)
  const root = createRoot(node)
  const dispose = () => {
    root.unmount()
    node.remove()
  }
  lifecycle.onDispose(dispose)
  signal.addEventListener('abort', dispose, { once: true })
  root.render(
    <ApplicationHostContext value={application}>
      <Shell
        load={createPageLoader(application, signal)}
        initialPending={context.state.exportPending === true}
        onPendingChange={(pending) => {
          context.state.exportPending = pending
        }}
      />
    </ApplicationHostContext>
  )
}
