/**
 * 面向用户实体的受控 Preview API。
 *
 * Preview Provider、ResourceStore 和插件生命周期仍由宿主控制；用户实体
 * 只能使用这里明确公开的无宿主状态 API。
 */
export { createMdxComponents } from './mdx-components.tsx'
export { previewCompilerVersion } from './preview-compiler.ts'
