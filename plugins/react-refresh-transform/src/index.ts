import type { Plugin } from '@lite-wiki/core'

export const reactRefreshContributionKey = 'react-refresh.runtime'

const reactRefreshTransformPlugin = {
  id: '@lite-wiki/react-refresh-transform',
  shell: false,
  version: '0.1.0',
  async register(context) {
    const { installReactRefresh } = await import('./runtime.ts')
    context.registerContribution(reactRefreshContributionKey, installReactRefresh(context.signal))
  },
} satisfies Plugin

export default reactRefreshTransformPlugin
