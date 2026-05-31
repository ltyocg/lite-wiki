import LiteWiki from '#lite-wiki/runtime'
import RootLayout from '$:/core/ui/layout.tsx'
import {StrictMode} from 'react'
import {createPortal} from 'react-dom'
import {createRoot} from 'react-dom/client'
import {isMdxPreviewErrorBoundary} from './core/caught-error-registry.ts'
import {ensureDocumentStyles} from './core/document-styles.ts'
import i18n from './core/i18n.ts'
import {readWorkspaceSeeds} from './data/entries-store.ts'

const components = LiteWiki.listComponents().sort((a, b) => a.path.localeCompare(b.path))
const seeds = readWorkspaceSeeds()

const updateDocumentTitle = () => {
  document.title = i18n.t('appTitle')
}

updateDocumentTitle()
i18n.on('languageChanged', updateDocumentTitle)

ensureDocumentStyles()

createRoot(document.createElement('div'), {
  onCaughtError(error, errorInfo) {
    if (isMdxPreviewErrorBoundary(errorInfo.errorBoundary)) {
      return
    }

    console.error(error)
  }
}).render(
  <StrictMode>
    {createPortal(
      <RootLayout
        components={components}
        seeds={seeds}
      />,
      document.body
    )}
  </StrictMode>
)

console.info(
  i18n.t('runtimeIndexSummary', {
    count: components.length,
    defaultValue: `The LiteWiki component workspace currently has ${components.length} loaded components.`
  })
)
