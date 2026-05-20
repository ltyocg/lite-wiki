import LiteWiki from '#lite-wiki/runtime'
import {StrictMode} from 'react'
import {createRoot} from 'react-dom/client'
import {App} from './App.tsx'
import site from './config/site.json' with {type: 'json'}
import i18n from './core/i18n.ts'
import {applyThemeMode, loadStoredThemeMode} from './core/theme.ts'
import wiki from './data/wiki.json' with {type: 'json'}
import appStyles from './styles/app.css' with {type: 'css'}

const components = LiteWiki.listComponents().sort((a, b) => a.path.localeCompare(b.path))

applyThemeMode(loadStoredThemeMode())

if (!document.adoptedStyleSheets.includes(appStyles)) {
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, appStyles]
}

const updateDocumentTitle = () => {
  document.title = i18n.t('appTitle', {defaultValue: site.title})
}

updateDocumentTitle()
i18n.on('languageChanged', updateDocumentTitle)

const mountNode = document.createElement('div')
mountNode.id = 'app'
document.body.appendChild(mountNode)

createRoot(mountNode, {
  onCaughtError(error, errorInfo) {
    if (isMdxPreviewCaughtError(errorInfo.componentStack)) {
      return
    }

    console.error(error)
  },
}).render(
  <StrictMode>
    <App
      components={components}
      seeds={wiki.documents}
      site={site}
    />
  </StrictMode>,
)

console.info(
  i18n.t('runtimeIndexSummary', {
    count: components.length,
    defaultValue: `The LiteWiki component workspace currently has ${components.length} loaded components.`,
  }),
)

function isMdxPreviewCaughtError(componentStack: string | undefined) {
  if (!componentStack) return false

  return componentStack.includes('\n    at MdxRenderer')
    || componentStack.includes('\n    at DocumentRenderer')
    || componentStack.includes('\n    at EntryCard')
}
