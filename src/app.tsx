import {startTransition, useDeferredValue, useEffect, useState} from 'react'
import type {LiteWikiComponent} from '#lite-wiki'
import add from './core/util/add.ts'

type SiteConfig = {
  title: string
  mode: string
}

type AppProps = {
  components: LiteWikiComponent[]
  site: SiteConfig
  welcomeText: string
}

export function App({components, site, welcomeText}: AppProps) {
  const [query, setQuery] = useState('')
  const [selectedPath, setSelectedPath] = useState<string | null>(components[0]?.path ?? null)
  const deferredQuery = useDeferredValue(query.trim().toLowerCase())
  const visibleComponents = deferredQuery === ''
    ? components
    : components.filter((component) => {
        const haystack = `${component.path}\n${component.type}`.toLowerCase()
        return haystack.includes(deferredQuery)
      })
  const selectedComponent = visibleComponents.find((component) => component.path === selectedPath) ?? visibleComponents[0] ?? null
  const scriptCount = components.filter((component) => component.type === 'application/javascript').length
  const resourceCount = components.length - scriptCount

  useEffect(() => {
    if (!selectedComponent) {
      if (selectedPath !== null) {
        setSelectedPath(null)
      }
      return
    }

    if (selectedComponent.path !== selectedPath) {
      setSelectedPath(selectedComponent.path)
    }
  }, [selectedComponent, selectedPath])

  return (
    <main className="app-shell">
      <section className="hero-panel">
        <p className="eyebrow">NATIVE REACT RUNTIME</p>
        <h1>{site.title}</h1>
        <p className="hero-copy">{welcomeText}</p>
        <div className="metric-grid">
          <MetricCard label="组件总数" value={String(components.length)} detail="直接来自 LiteWiki 组件仓库" />
          <MetricCard label="运行模式" value={site.mode} detail="React UI 由 $:/main.js 启动" />
          <MetricCard label="示例函数" value={String(add(14, 28))} detail="证明普通 TS 模块与 React 组件可共存" />
        </div>
      </section>

      <section className="content-grid">
        <section className="panel panel-soft">
          <div className="panel-stack">
            <div>
              <h2>运行时摘要</h2>
              <p className="panel-copy">React 界面直接消费 LiteWiki 运行时，不经过插件层或额外兼容层。</p>
            </div>
            <ul className="fact-list">
              <li>{scriptCount} 个 JS 模块</li>
              <li>{resourceCount} 个文本资源</li>
              <li>入口模块：$:/main.js</li>
              <li>UI 渲染器：react-dom/client</li>
            </ul>
            <div className="callout-card">
              <span className="callout-label">筛选状态</span>
              <strong>{visibleComponents.length}</strong>
              <p>当前筛选结果中的组件数量。</p>
            </div>
          </div>
        </section>

        <section className="panel panel-strong">
          <div className="explorer-header">
            <div>
              <h2>React 组件浏览器</h2>
              <p className="panel-copy">搜索和选中状态都由 React 管理，右侧预览展示当前组件文本。</p>
            </div>
            <label className="search-box">
              <span>筛选组件</span>
              <input
                value={query}
                onChange={(event) => {
                  const nextValue = event.target.value
                  startTransition(() => {
                    setQuery(nextValue)
                  })
                }}
                placeholder="输入路径或 MIME 类型"
              />
            </label>
          </div>

          <div className="explorer-body">
            <div className="component-list">
              {visibleComponents.length === 0 ? (
                <div className="empty-list">没有匹配的组件。</div>
              ) : (
                visibleComponents.map((component) => (
                  <button
                    key={component.path}
                    type="button"
                    className="component-item"
                    data-active={selectedComponent?.path === component.path ? 'true' : 'false'}
                    onClick={() => {
                      startTransition(() => {
                        setSelectedPath(component.path)
                      })
                    }}
                  >
                    <strong>{component.path}</strong>
                    <span>{component.type}</span>
                  </button>
                ))
              )}
            </div>

            <article className="component-preview">
              {selectedComponent ? (
                <>
                  <span className="preview-badge">{selectedComponent.type}</span>
                  <h3>{selectedComponent.path}</h3>
                  <div className="preview-meta">
                    <span>{selectedComponent.text.length} 个字符</span>
                    <span>{selectedComponent.type === 'application/javascript' ? '可执行模块' : '文本资源'}</span>
                  </div>
                  <pre className="preview-code">{selectedComponent.text}</pre>
                </>
              ) : (
                <p className="empty-state">当前没有可展示的组件。</p>
              )}
            </article>
          </div>
        </section>
      </section>
    </main>
  )
}

type MetricCardProps = {
  detail: string
  label: string
  value: string
}

function MetricCard({detail, label, value}: MetricCardProps) {
  return (
    <article className="metric-card">
      <p className="metric-label">{label}</p>
      <strong className="metric-value">{value}</strong>
      <span className="metric-detail">{detail}</span>
    </article>
  )
}
