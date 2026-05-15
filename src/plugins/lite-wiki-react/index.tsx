import {StrictMode} from 'react'
import {createRoot} from 'react-dom/client'
import type {LiteWikiPluginModule} from '#lite-wiki'
import App from './app.tsx'

const LiteWikiReactPlugin: LiteWikiPluginModule = {
  activate(context) {
    const rootElement = document.body.appendChild(document.createElement('main'))
    createRoot(rootElement).render(
      <StrictMode>
        <App wiki={context.wiki} log={context.log} />
      </StrictMode>
    )
  },
}

export const plugin = LiteWikiReactPlugin
export default LiteWikiReactPlugin