import type { ApplicationShellContext } from '../../kernel/index.ts'

export default function mountMinimalShell({ container, host }: ApplicationShellContext): void {
  if (!(container instanceof HTMLElement)) {
    throw new Error('Minimal Shell 需要挂载到 HTMLElement。')
  }

  const main = document.createElement('main')
  main.style.boxSizing = 'border-box'
  main.style.minHeight = '100vh'
  main.style.padding = '2rem'
  main.style.fontFamily = 'system-ui, sans-serif'
  main.style.color = '#1f2937'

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
