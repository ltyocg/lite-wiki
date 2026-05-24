import LiteWiki from '#lite-wiki/runtime'
import RootLayout from '$:/core/ui/layout.tsx'
import {StrictMode} from 'react'
import {createPortal} from 'react-dom'
import {createRoot} from 'react-dom/client'
import site from './config/site.json' with {type: 'json'}
import {isMdxPreviewErrorBoundary} from './core/caught-error-registry.ts'
import i18n from './core/i18n.ts'
import {ensureTailwindRuntime} from './core/tailwind-runtime.ts'
import {applyColorScheme} from './core/ui/hooks/useColorScheme.ts'
import wikiData from './data/wiki.json' with {type: 'json'}

const components = LiteWiki.listComponents().sort((a, b) => a.path.localeCompare(b.path))

applyColorScheme()

const updateDocumentTitle = () => {
  document.title = i18n.t('appTitle', {defaultValue: site.title})
}

updateDocumentTitle()
i18n.on('languageChanged', updateDocumentTitle)

await ensureTailwindRuntime()

createRoot(document.createElement('div'), {
  onCaughtError(error, errorInfo) {
    if (isMdxPreviewErrorBoundary(errorInfo.errorBoundary)) {
      return
    }

    console.error(error)
  }
}).render(
  <StrictMode>
    {createPortal(<RootLayout components={components} seeds={wikiData.documents} site={site}/>, document.body)}
  </StrictMode>
)

console.info(
  i18n.t('runtimeIndexSummary', {
    count: components.length,
    defaultValue: `The LiteWiki component workspace currently has ${components.length} loaded components.`
  })
)
