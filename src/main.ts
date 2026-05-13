import LiteWiki from '#lite-wiki'
import appStyles from '$:/content/app.css' with {type: 'css'}
import siteInfo from '$:/content/site.json' with {type: 'json'}
import add from '$:/util/add.ts'

const sum = add(1, 2)
const welcomeText = LiteWiki.getText('$:/content/welcome.txt') ?? 'LiteWiki'
const typedSiteInfo = siteInfo as { title?: string; mode?: string } | null
const componentPaths = LiteWiki.listComponents().map((component) => component.path)

document.adoptedStyleSheets = [...document.adoptedStyleSheets, appStyles]

const app = document.createElement('main')

const title = document.createElement('h1')
title.textContent = typedSiteInfo?.title ?? 'LiteWiki MVP 原型'

const summary = document.createElement('p')
summary.textContent = `${welcomeText} 当前模式：${typedSiteInfo?.mode ?? 'unknown'}。`

const calculation = document.createElement('p')
calculation.textContent = `模块导入校验：1 + 2 = ${sum}`

const componentCount = document.createElement('p')
componentCount.textContent = `已装载组件数：${componentPaths.length}`

const listTitle = document.createElement('h2')
listTitle.textContent = '组件列表'

const list = document.createElement('ul')
for (const componentPath of componentPaths) {
  const item = document.createElement('li')
  item.textContent = componentPath
  list.appendChild(item)
}

app.append(title, summary, calculation, componentCount, listTitle, list)
document.body.appendChild(app)
