import { definePluginContentModules } from '@lite-wiki/core/content-modules'
import { compile } from './css-handler.ts'
import { cssModuleContentType } from './source.ts'

export default definePluginContentModules((request) =>
  request.kind === 'compiler' && request.contentType === cssModuleContentType ? compile : null
)
