import type { ContentModuleCompileOptions } from '@lite-wiki/core'
import { createLocalCssModuleSource } from './source.ts'

export function compile(source: string, options: ContentModuleCompileOptions): string {
  return createLocalCssModuleSource(source, options.path)
}
