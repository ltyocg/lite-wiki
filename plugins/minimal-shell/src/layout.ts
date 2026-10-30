import type { ApplicationShellContext } from '@lite-wiki/core'

export default function mountMinimalShell({ host, signal }: ApplicationShellContext): void {
  const container = document.createElement('div')
  document.body.append(container)
  signal.addEventListener('abort', () => container.remove(), { once: true })
  const main = document.createElement('main')
  main.attributeStyleMap.set('box-sizing', 'border-box')
  main.attributeStyleMap.set('min-height', '100vh')
  main.attributeStyleMap.set('padding', '2rem')
  main.attributeStyleMap.set('font-family', 'system-ui, sans-serif')
  main.attributeStyleMap.set('color', '#1f2937')

  const heading = document.createElement('h1')
  heading.textContent = 'LiteWiki Minimal Shell'

  const description = document.createElement('p')
  description.textContent = '这是一个只验证宿主和插件启动链路的最小应用 Shell。'

  const pluginList = document.createElement('ul')
  for (const plugin of host.listPlugins()) {
    const item = document.createElement('li')
    item.textContent = `${plugin.id}@${plugin.version}`
    pluginList.append(item)
  }

  main.append(heading, description, pluginList)
  container.replaceChildren(main)
}
