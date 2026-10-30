import type { Plugin } from '@lite-wiki/core'
import { installReactRefresh } from './runtime.ts'

export const reactRefreshContributionKey = 'react-refresh.runtime'

const reactRefreshTransformPlugin = {
  id: '@lite-wiki/react-refresh-transform',
  shell: false,
  version: '0.1.0',
  register(context) {
    context.registerContribution(reactRefreshContributionKey, installReactRefresh(context.signal))
  }
} satisfies Plugin

export default reactRefreshTransformPlugin
