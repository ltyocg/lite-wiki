import LiteWiki from '#lite-wiki/runtime'
import RootLayout from '$:/core/ui/layout.tsx'
import {StrictMode} from 'react'
import {createPortal} from 'react-dom'
import {createRoot} from 'react-dom/client'
import site from './config/site.json' with {type: 'json'}
import {isMdxPreviewErrorBoundary} from './core/caught-error-registry.ts'
import {ensureDocumentStyles} from './core/document-styles.ts'
import i18n from './core/i18n.ts'
import wiki from './data/wiki.json' with {type: 'json'}
import type {WorkspaceSeeds} from './features/wiki/types.ts'

const components = LiteWiki.listComponents().sort((a, b) => a.path.localeCompare(b.path))

const updateDocumentTitle = () => {
  document.title = i18n.t('appTitle', {defaultValue: site.title})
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
        seeds={wiki as WorkspaceSeeds}
        site={site}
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
