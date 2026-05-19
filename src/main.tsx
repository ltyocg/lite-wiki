import LiteWiki from '#lite-wiki/runtime'
import {StrictMode} from 'react'
import {createRoot} from 'react-dom/client'
import {App} from './App.tsx'
import appStyles from './core/content/app.css' with {type: 'css'}
import site from './core/content/site.json' with {type: 'json'}
import wiki from './core/content/wiki.json' with {type: 'json'}

const components = LiteWiki.listComponents().sort((a, b) => a.path.localeCompare(b.path))

if (!document.adoptedStyleSheets.includes(appStyles)) {
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, appStyles]
}

document.title = site.title

const mountNode = document.createElement('div')
mountNode.id = 'app'
document.body.appendChild(mountNode)

createRoot(mountNode).render(
  <StrictMode>
    <App
      components={components}
      seeds={wiki.documents}
      site={site}
    />
  </StrictMode>,
)

console.info(
  `LiteWiki 启动完成。已装载 ${components.length} 个组件，并启用 React 界面。`,
)
