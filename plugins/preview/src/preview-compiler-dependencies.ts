import {
  defineSharedObjectKey,
  getGlobalSharedObjectRegistry,
  getOrCreateGlobalSharedObjectRegistry,
} from '@lite-wiki/runtime'

export type PreviewCompilerDependencies = {
  compileMdx(source: string, format: 'md' | 'mdx'): Promise<string>
  transformJsx(
    source: string,
    options?: {
      fileName?: string
      typescript?: boolean
    },
  ): string
}

const dependenciesKey = defineSharedObjectKey<PreviewCompilerDependencies>('lite-wiki.preview-compiler-dependencies')

export function installPreviewCompilerDependencies(dependencies: PreviewCompilerDependencies): void {
  getOrCreateGlobalSharedObjectRegistry().set(dependenciesKey, dependencies)
}

export function getPreviewCompilerDependencies(): PreviewCompilerDependencies {
  return getGlobalSharedObjectRegistry().require(dependenciesKey)
}
