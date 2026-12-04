import { type ComponentPropsWithoutRef, type ComponentType, createContext, use } from 'react'

type MdxComponents = {
  a?: ComponentType<ComponentPropsWithoutRef<'a'>>
  img?: ComponentType<ComponentPropsWithoutRef<'img'>>
}

export const MdxComponentsContext = createContext<MdxComponents>({})

/**
 * 读取当前阅读器的元素映射，供正文及其导入的 MDX 使用。
 * `@mdx-js/mdx` 的 `providerImportSource` 只指定模块路径。
 * 编译产物固定导入 `useMDXComponents`，并在渲染时无参调用，因此必须保留此命名导出。
 */
export function useMDXComponents(): MdxComponents {
  return use(MdxComponentsContext)
}
