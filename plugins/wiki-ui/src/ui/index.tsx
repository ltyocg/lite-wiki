import { adoptStyleSheet, collectRequiredPlugins, defineApplicationUI, serverConnectionMetaName } from '@lite-wiki/core'
import { ApplicationHostContext } from '@lite-wiki/react/hooks'
import { createRoot } from 'react-dom/client'
import type { OptionalPlugin } from './optional-plugins.tsx'
import { createPageLoader } from './page-loader.ts'
import { type ServerSave, startServerSave } from './server-save.ts'
import variables from './variables.css' with { type: 'css' }
import styles from './wiki-ui.module.css'
import { WikiUI } from './wiki-ui.tsx'

export default defineApplicationUI({
  mount({ application, signal, state, sessionSignal }) {
    const { document, resourceStore } = application
    const enabled = application.listEnabledPlugins()
    const required = collectRequiredPlugins(enabled, ['@lite-wiki/wiki-ui'])
    const declared = new Set(required.flatMap((plugin) => plugin.optionalPluginDependencies ?? []))
    const optionalPlugins: OptionalPlugin[] = [...declared]
      .filter((id) => !required.some((plugin) => plugin.id === id))
      .map((id) => ({
        id,
        state: enabled.some((plugin) => plugin.id === id)
          ? 'enabled'
          : resourceStore.getBundle(`$:/plugins/${id}`)
            ? 'disabled'
            : 'missing'
      }))
    const etag = document.querySelector<HTMLMetaElement>(`head > meta[name="${serverConnectionMetaName}"]`)?.content
    const serverSave =
      etag && /^https?:$/.test(document.location.protocol)
        ? ((state.serverSave ??= startServerSave({
            store: resourceStore,
            url: new URL('/api/v1/wiki', document.URL),
            etag,
            signal: sessionSignal
          })) as ServerSave)
        : undefined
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
          optionalPlugins={optionalPlugins}
          serverSave={serverSave}
          initialPending={state.exportPending === true}
          onPendingChange={(pending) => {
            state.exportPending = pending
          }}
        />
      </ApplicationHostContext>
    )
  }
})
