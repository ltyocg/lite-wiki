import {StrictMode} from 'react'
import {createRoot} from 'react-dom/client'
import LiteWiki from '#lite-wiki'
import {App} from './app.tsx'

type SiteConfig = {
  title: string
  mode: string
}

const site = readJsonComponent<SiteConfig>(
  '$:/core/content/site.json',
  {
    title: 'LiteWiki',
    mode: 'single-html-readonly',
  },
)
const welcomeText = LiteWiki.getText('$:/core/content/welcome.txt') ?? 'LiteWiki 已启动。'
const appCss = LiteWiki.getText('$:/core/content/app.css') ?? ''
const components = LiteWiki.listComponents().sort((a, b) => a.path.localeCompare(b.path))

if (appCss) {
  const styleElement = document.createElement('style')
  styleElement.textContent = appCss
  document.head.appendChild(styleElement)
}

document.title = site.title

const mountNode = document.createElement('div')
mountNode.id = 'app'
document.body.appendChild(mountNode)

createRoot(mountNode).render(
  <StrictMode>
    <App
      components={components}
      site={site}
      welcomeText={welcomeText}
    />
  </StrictMode>,
)

console.info(
  `LiteWiki 启动完成。已装载 ${components.length} 个组件，并启用 React 界面。`,
)

function readJsonComponent<T>(path: string, fallback: T): T {
  const rawText = LiteWiki.getText(path)
  if (!rawText) {
    return fallback
  }

  try {
    return JSON.parse(rawText) as T
  } catch {
    return fallback
  }
}
