import { definePluginContentModules } from '@lite-wiki/core/content-modules'

const contentType = 'text/x-uppercase'
const compile = (source: string) => `export default ${JSON.stringify(source.toUpperCase())}`

export default definePluginContentModules((request, text: string) => {
  if (request.kind === 'compiler') return request.contentType === contentType ? compile : null
  return request.specifier === '$:/example/message' ? { id: request.specifier, contentType, source: text } : null
})
