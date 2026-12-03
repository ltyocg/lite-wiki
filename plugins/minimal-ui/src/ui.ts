import type { ApplicationUIContext, IApplicationUI } from '@lite-wiki/core'

export default {
  mount({ application: { document: targetDocument, localization }, host, signal }: ApplicationUIContext) {
    signal.throwIfAborted()
    const container = targetDocument.createElement('div')
    targetDocument.body.append(container)
    signal.addEventListener('abort', () => container.remove(), { once: true })
    const main = targetDocument.createElement('main')
    main.attributeStyleMap.set('box-sizing', 'border-box')
    main.attributeStyleMap.set('min-height', '100vh')
    main.attributeStyleMap.set('padding', '2rem')
    main.attributeStyleMap.set('font-family', 'system-ui, sans-serif')
    main.attributeStyleMap.set('color', '#1f2937')

    const heading = targetDocument.createElement('h1')
    heading.textContent = 'LiteWiki Minimal UI'

    const description = targetDocument.createElement('p')
    description.textContent = localization.t('@lite-wiki/minimal-ui:uiDescription')

    const pluginList = targetDocument.createElement('ul')
    for (const plugin of host.listPlugins()) {
      const item = targetDocument.createElement('li')
      item.textContent = `${plugin.id}@${plugin.version}`
      pluginList.append(item)
    }

    main.append(heading, description, pluginList)
    container.replaceChildren(main)
  }
} satisfies IApplicationUI
