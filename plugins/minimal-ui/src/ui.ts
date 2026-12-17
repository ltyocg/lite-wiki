import { createPluginPackageManager, defineApplicationUI } from '@lite-wiki/core'

export default defineApplicationUI({
  mount({ application, signal, state }) {
    const { document: targetDocument, localization, resourceStore } = application
    const packages = createPluginPackageManager(resourceStore)
    const container = targetDocument.body.appendChild(targetDocument.createElement('div'))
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
    const label = targetDocument.createElement('label')
    const labelText = targetDocument.createElement('span')
    const input = targetDocument.createElement('input')
    input.type = 'file'
    input.accept = '.json,application/json'
    label.append(labelText, input)
    const save = targetDocument.createElement('button')
    save.type = 'button'
    const status = targetDocument.createElement('p')
    status.setAttribute('role', 'status')
    const t = localization.forNamespace('@lite-wiki/minimal-ui')
    const translate = () => {
      description.textContent = t('uiDescription')
      labelText.textContent = t('install')
      save.textContent = t('save')
      if (typeof state.installedPlugin === 'string') status.textContent = t('installed', { id: state.installedPlugin })
    }
    translate()
    localization.subscribe(translate, { signal })

    const pluginList = targetDocument.createElement('ul')
    for (const plugin of application.listEnabledPlugins()) {
      const item = targetDocument.createElement('li')
      item.textContent = `${plugin.id}@${plugin.version}`
      pluginList.append(item)
    }

    const report = (error: unknown) => {
      if (!signal.aborted) status.textContent = error instanceof Error ? error.message : String(error)
    }
    input.addEventListener(
      'change',
      async () => {
        const file = input.files?.[0]
        if (!file || input.disabled) return
        input.disabled = save.disabled = true
        delete state.installedPlugin
        try {
          const text = await file.text()
          signal.throwIfAborted()
          const installed = packages.install(JSON.parse(text), { enabled: true })
          state.installedPlugin = installed.manifest.id
          translate()
        } catch (error) {
          report(error)
        } finally {
          input.value = ''
          input.disabled = save.disabled = false
        }
      },
      { signal }
    )
    save.addEventListener(
      'click',
      () => {
        void application.saveHtml().catch(report)
      },
      { signal }
    )
    main.append(heading, description, pluginList, label, save, status)
    container.replaceChildren(main)
  }
})
