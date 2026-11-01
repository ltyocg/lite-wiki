import { definePluginHtml } from '@lite-wiki/core'

export default definePluginHtml((items) => {
  const element = document.createElement('noscript')
  const list = document.createElement('ul')
  for (const item of items) {
    const entry = document.createElement('li')
    entry.textContent = item.id
    list.append(entry)
  }
  element.append(list)
  return [element]
})
