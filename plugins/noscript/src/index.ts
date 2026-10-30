import type { Plugin } from '@lite-wiki/core'

const noscriptPlugin = {
  id: '@lite-wiki/noscript',
  version: '0.1.0',
  html: [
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
  ],
  register() {
  },
} satisfies Plugin

export default noscriptPlugin
