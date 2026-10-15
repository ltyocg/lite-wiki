import type { ApplicationPluginModule } from '../../kernel/index.ts'

const minimalShellPlugin = {
  id: '@lite-wiki/minimal-shell',
  shell: true,
  version: '1.0.0',
  register() {},
} satisfies ApplicationPluginModule

export default minimalShellPlugin
