import { definePluginContentModules } from '@lite-wiki/core/content-modules'
import { compile } from './jsx-handler.ts'

export default definePluginContentModules((request) =>
  request.kind === 'compiler' && (request.contentType === 'text/jsx' || request.contentType === 'text/tsx')
    ? compile
    : null
)
