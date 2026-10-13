import RootLayout from 'lw://system/core/ui/layout.tsx'
import LiteWiki from 'lw://system/runtime/lite-wiki.js'
import {StrictMode} from 'react'
import {createPortal} from 'react-dom'
import {createRoot} from 'react-dom/client'
import {isMdxPreviewErrorBoundary} from './core/caught-error-registry.ts'
import {ensureDocumentStyles} from './core/document-styles.ts'
import i18n from './core/i18n.ts'
import {readWorkspaceSeeds} from './data/local-store.ts'
import {PluginHost} from './kernel/index.ts'
import {createWikiDomainPlugin, wikiDomainServicesContributionId, wikiDomainServicesContributionType} from './plugins/wiki-domain/index.ts'
import type {WikiDomainServices} from './plugins/wiki-domain/services.ts'

const components = LiteWiki.listComponents().sort((a, b) => a.path.localeCompare(b.path))
const seeds = readWorkspaceSeeds()
const wikiDomainHost = new PluginHost({ kernelVersion: '1.0.0' })
wikiDomainHost.register(createWikiDomainPlugin())
await wikiDomainHost.start()
const wikiDomain = wikiDomainHost.contributions.get<WikiDomainServices>(
  wikiDomainServicesContributionType,
  wikiDomainServicesContributionId,
)
if (!wikiDomain) throw new Error('未找到 Wiki Domain 插件服务。')

const updateDocumentTitle = () => {
  document.title = i18n.t('appTitle')
}

updateDocumentTitle()
i18n.on('languageChanged', updateDocumentTitle)

ensureDocumentStyles()

createRoot(document.createElement('div'), {
  onCaughtError(error, errorInfo) {
    if (isMdxPreviewErrorBoundary(errorInfo.errorBoundary)) return
    console.error(error)
  },
}).render(<StrictMode>{createPortal(<RootLayout seeds={seeds} wikiDomain={wikiDomain} />, document.body)}</StrictMode>)

console.info(
  i18n.t('runtimeIndexSummary', {
    count: components.length,
    defaultValue: `The LiteWiki component workspace currently has ${components.length} loaded components.`,
  }),
)
