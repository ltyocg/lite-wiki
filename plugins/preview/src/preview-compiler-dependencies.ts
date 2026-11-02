import { defineSharedKey, getSharedSingletons } from '@lite-wiki/runtime'

export type PreviewCompilerDependencies = {
  compileMdx(source: string, format: 'md' | 'mdx'): Promise<string>
}

const dependenciesKey = defineSharedKey<PreviewCompilerDependencies>('lite-wiki.preview-compiler-dependencies')

export function installPreviewCompilerDependencies(dependencies: PreviewCompilerDependencies): void {
  getSharedSingletons().set(dependenciesKey, dependencies)
}

export function getPreviewCompilerDependencies(): PreviewCompilerDependencies {
  return getSharedSingletons().require(dependenciesKey)
}
