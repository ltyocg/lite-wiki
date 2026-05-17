import LiteWiki from '#lite-wiki'
import add from './core/util/add.ts'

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
let selectedPath = components[0]?.path ?? null

if (appCss) {
  const styleElement = document.createElement('style')
  styleElement.textContent = appCss
  document.head.appendChild(styleElement)
}

document.title = site.title
renderApp()

console.info(
  `LiteWiki 启动完成。已装载 ${components.length} 个组件。`,
)

function renderApp() {
  const app = document.createElement('main')
  app.className = 'app-shell'

  const hero = document.createElement('section')
  hero.className = 'hero-panel'

  const eyebrow = document.createElement('p')
  eyebrow.className = 'eyebrow'
  eyebrow.textContent = 'SINGLE HTML WIKI'

  const title = document.createElement('h1')
  title.textContent = site.title

  const intro = document.createElement('p')
  intro.className = 'hero-copy'
  intro.textContent = welcomeText

  const metricGrid = document.createElement('div')
  metricGrid.className = 'metric-grid'
  metricGrid.append(
    createMetricCard('组件总数', String(components.length), '来自内嵌组件仓库'),
    createMetricCard('运行模式', site.mode, '当前原型为只读单文件'),
    createMetricCard('示例函数', String(add(14, 28)), '来自 src/core/util/add.ts'),
  )

  hero.append(eyebrow, title, intro, metricGrid)

  const contentGrid = document.createElement('section')
  contentGrid.className = 'content-grid'

  const manifestPanel = document.createElement('section')
  manifestPanel.className = 'panel panel-soft'

  const manifestTitle = document.createElement('h2')
  manifestTitle.textContent = '运行时摘要'

  const manifestLead = document.createElement('p')
  manifestLead.className = 'panel-copy'
  manifestLead.textContent = '这个界面直接读取 LiteWiki 运行时中的组件仓库，没有插件层。'

  const facts = document.createElement('ul')
  facts.className = 'fact-list'
  facts.append(
    createFact(`${components.filter((component) => component.type === 'application/javascript').length} 个 JS 模块`),
    createFact(`${components.filter((component) => component.type !== 'application/javascript').length} 个文本资源`),
    createFact(`入口模块：$:/main.js`),
    createFact(`示例站点标题：${site.title}`),
  )

  manifestPanel.append(manifestTitle, manifestLead, facts)

  const explorerPanel = document.createElement('section')
  explorerPanel.className = 'panel panel-strong'

  const explorerHeader = document.createElement('div')
  explorerHeader.className = 'explorer-header'

  const explorerTitle = document.createElement('h2')
  explorerTitle.textContent = '组件浏览器'

  const explorerHint = document.createElement('p')
  explorerHint.className = 'panel-copy'
  explorerHint.textContent = '点击左侧组件，右侧查看运行时中的文本内容。'

  explorerHeader.append(explorerTitle, explorerHint)

  const explorerBody = document.createElement('div')
  explorerBody.className = 'explorer-body'

  const componentList = document.createElement('div')
  componentList.className = 'component-list'

  const preview = document.createElement('article')
  preview.className = 'component-preview'

  for (const component of components) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'component-item'
    if (component.path === selectedPath) {
      button.dataset.active = 'true'
    }

    const name = document.createElement('strong')
    name.textContent = component.path

    const meta = document.createElement('span')
    meta.textContent = component.type

    button.append(name, meta)
    button.addEventListener('click', () => {
      selectedPath = component.path
      syncActiveState(componentList)
      renderPreview(preview)
    })
    componentList.appendChild(button)
  }

  explorerBody.append(componentList, preview)
  explorerPanel.append(explorerHeader, explorerBody)
  contentGrid.append(manifestPanel, explorerPanel)

  app.append(hero, contentGrid)
  document.body.appendChild(app)
  renderPreview(preview)
}

function renderPreview(container: HTMLElement) {
  container.replaceChildren()

  if (!selectedPath) {
    const empty = document.createElement('p')
    empty.className = 'empty-state'
    empty.textContent = '当前没有可展示的组件。'
    container.appendChild(empty)
    return
  }

  const component = LiteWiki.getComponent(selectedPath)
  if (!component) {
    const missing = document.createElement('p')
    missing.className = 'empty-state'
    missing.textContent = `未找到组件：${selectedPath}`
    container.appendChild(missing)
    return
  }

  const badge = document.createElement('span')
  badge.className = 'preview-badge'
  badge.textContent = component.type

  const title = document.createElement('h3')
  title.textContent = component.path

  const body = document.createElement('pre')
  body.className = 'preview-code'
  body.textContent = component.text

  container.append(badge, title, body)
}

function createMetricCard(label: string, value: string, detail: string): HTMLElement {
  const card = document.createElement('article')
  card.className = 'metric-card'

  const metricLabel = document.createElement('p')
  metricLabel.className = 'metric-label'
  metricLabel.textContent = label

  const metricValue = document.createElement('strong')
  metricValue.className = 'metric-value'
  metricValue.textContent = value

  const metricDetail = document.createElement('span')
  metricDetail.className = 'metric-detail'
  metricDetail.textContent = detail

  card.append(metricLabel, metricValue, metricDetail)
  return card
}

function createFact(text: string): HTMLElement {
  const item = document.createElement('li')
  item.textContent = text
  return item
}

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

function syncActiveState(container: HTMLElement) {
  for (const element of container.querySelectorAll<HTMLButtonElement>('.component-item')) {
    element.dataset.active = element.querySelector('strong')?.textContent === selectedPath ? 'true' : 'false'
  }
}
