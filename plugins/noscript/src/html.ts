import type { PluginHtmlContribution } from '@lite-wiki/core'

export default [
  {
    tagName: 'noscript',
    render({ items, document }, element) {
      const list = document.createElement('ul')
      for (const item of items) {
        const entry = document.createElement('li')
        entry.textContent = item.id
        list.append(entry)
      }
      element.replaceChildren(list)
    },
  },
] satisfies readonly PluginHtmlContribution[]
