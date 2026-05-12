import add from './util/add.ts'

const sum = add(1, 2)
const welcomeText = window.LiteWiki.getText('$:/content/welcome.txt') ?? 'LiteWiki'
const siteInfo = window.LiteWiki.getJson('$:/content/site.json') as { title?: string; mode?: string } | null
const componentPaths = window.LiteWiki.listComponents().map((component) => component.path)

const app = document.createElement('main')
app.style.maxWidth = '720px'
app.style.margin = '40px auto'
app.style.padding = '24px'
app.style.fontFamily = '"Microsoft YaHei", sans-serif'
app.style.lineHeight = '1.6'

const title = document.createElement('h1')
title.textContent = siteInfo?.title ?? 'LiteWiki MVP 原型'

const summary = document.createElement('p')
summary.textContent = `${welcomeText} 当前模式：${siteInfo?.mode ?? 'unknown'}。`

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
