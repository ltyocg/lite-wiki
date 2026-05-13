import LiteWiki from '#lite-wiki'
import appStyles from '$:/content/app.css' with {type: 'css'}
import siteInfo from '$:/content/site.json' with {type: 'json'}
import add from '$:/util/add.ts'
import React from 'react'
import {createRoot} from 'react-dom/client'

type SiteInfo = {
  title?: string
  mode?: string
}

const sum = add(1, 2)
const welcomeText = LiteWiki.getText('$:/content/welcome.txt') ?? 'LiteWiki'
const typedSiteInfo = siteInfo as SiteInfo | null
const componentPaths = LiteWiki.listComponents().map((component) => component.path)

document.adoptedStyleSheets = [...document.adoptedStyleSheets, appStyles]

const rootElement = document.createElement('main')
document.body.appendChild(rootElement)

createRoot(rootElement).render(
  <React.StrictMode>
    <App
      componentPaths={componentPaths}
      mode={typedSiteInfo?.mode ?? 'unknown'}
      sum={sum}
      title={typedSiteInfo?.title ?? 'LiteWiki MVP 原型'}
      welcomeText={welcomeText}
    />
  </React.StrictMode>,
)

function App(props: {
  componentPaths: string[]
  mode: string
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
      <h2>组件列表</h2>
      <ul>
        {props.componentPaths.map((componentPath) => (
          <li key={componentPath}>{componentPath}</li>
        ))}
      </ul>
    </>
  )
}
