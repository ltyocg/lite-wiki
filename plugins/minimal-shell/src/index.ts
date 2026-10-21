import type { LiteWikiPlugin } from '@lite-wiki/core'

const minimalShellPlugin = {
  id: '@lite-wiki/minimal-shell',
  shell: true,
  version: '1.0.0',
  register() {},
} satisfies LiteWikiPlugin

export default minimalShellPlugin
