import LiteWiki from '#lite-wiki'
import appStyles from '$:/core/content/app.css' with {type: 'css'}
import siteInfo from '$:/core/content/site.json' with {type: 'json'}
import add from '$:/core/util/add.ts'
import {StrictMode} from 'react'
import {createRoot} from 'react-dom/client'

type SiteInfo = {
  title?: string
  mode?: string
}

const sum = add(1, 2)
const welcomeText = LiteWiki.getText('$:/core/content/welcome.txt') ?? 'LiteWiki'
const typedSiteInfo = siteInfo as SiteInfo | null
const componentPaths = LiteWiki.listComponents().map((component) => component.path)
const pluginRecords = LiteWiki.listPlugins()

document.adoptedStyleSheets = [...document.adoptedStyleSheets, appStyles]
const rootElement = document.body.appendChild(document.createElement('main'))
createRoot(rootElement).render(
  <StrictMode>
    <App
      componentPaths={componentPaths}
      mode={typedSiteInfo?.mode ?? 'unknown'}
      plugins={pluginRecords}
      sum={sum}
      title={typedSiteInfo?.title ?? 'LiteWiki MVP 原型'}
      welcomeText={welcomeText}
    />
  </StrictMode>
)

function App(props: {
  componentPaths: string[]
  mode: string
  plugins: ReturnType<typeof LiteWiki.listPlugins>
  sum: number
  title: string
  welcomeText: string
}) {
  return (
    <>
      <h1>{props.title}</h1>
      <p>{props.welcomeText} 当前模式：{props.mode}。</p>
      <p>模块导入校验：1 + 2 = {props.sum}</p>
      <p>已装载组件数：{props.componentPaths.length}</p>
      <p>已发现插件数：{props.plugins.length}</p>
      <h2>插件列表</h2>
      <ul>
        {props.plugins.map((plugin) => (
          <li key={plugin.manifest.id}>
            {plugin.manifest.id} ({plugin.status})
            {plugin.error ? ` - ${plugin.error}` : ''}
          </li>
        ))}
      </ul>
      <h2>组件列表</h2>
      <ul>
        {props.componentPaths.map((componentPath) => (
          <li key={componentPath}>{componentPath}</li>
        ))}
      </ul>
    </>
  )
}
