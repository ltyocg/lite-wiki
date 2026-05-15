import type {LiteWikiRuntime} from '#lite-wiki'
import appStyles from '$:/core/content/app.css' with {type: 'css'}
import siteInfo from '$:/core/content/site.json' with {type: 'json'}
import add from '$:/core/util/add.ts'

type SiteInfo = {
  title?: string
  mode?: string
}

export default function App(props: {
  wiki: LiteWikiRuntime
  log: Pick<Console, 'info' | 'warn' | 'error'>
}) {
  const {wiki} = props
  const sum = add(1, 2)
  const welcomeText = wiki.getText('$:/core/content/welcome.txt') ?? 'LiteWiki'
  const typedSiteInfo = siteInfo as SiteInfo | null
  const componentPaths = wiki.listComponents().map((component) => component.path)
  const pluginRecords = wiki.listPlugins()

  document.adoptedStyleSheets = [...document.adoptedStyleSheets, appStyles]

  return (
    <>
      <h1>{typedSiteInfo?.title ?? 'LiteWiki MVP 原型'}</h1>
      <p>{welcomeText} 当前模式：{typedSiteInfo?.mode ?? 'unknown'}。</p>
      <p>模块导入校验：1 + 2 = {sum}</p>
      <p>已装载组件数：{componentPaths.length}</p>
      <p>已发现插件数：{pluginRecords.length}</p>
      <h2>插件列表</h2>
      <ul>
        {pluginRecords.map((plugin) => (
          <li key={plugin.manifest.id}>
            {plugin.manifest.id} ({plugin.status})
            {plugin.error ? ` - ${plugin.error}` : ''}
          </li>
        ))}
      </ul>
      <h2>组件列表</h2>
      <ul>
        {componentPaths.map((componentPath) => (
          <li key={componentPath}>{componentPath}</li>
        ))}
      </ul>
    </>
  )
}