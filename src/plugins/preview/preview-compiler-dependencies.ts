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

const dependenciesKeyDescription = 'lite-wiki.preview-compiler-dependencies'

export function installPreviewCompilerDependencies(dependencies: PreviewCompilerDependencies): void {
  ;(globalThis as Record<PropertyKey, unknown>)[Symbol.for(dependenciesKeyDescription)] = dependencies
}

export function getPreviewCompilerDependencies(): PreviewCompilerDependencies {
  const dependencies = (globalThis as Record<PropertyKey, unknown>)[Symbol.for(dependenciesKeyDescription)]
  if (!dependencies || typeof dependencies !== 'object') {
    throw new Error('未加载 LiteWiki 预览编译器依赖。')
  }
  return dependencies as PreviewCompilerDependencies
}
