import { createLocalCssModuleSource } from './source.ts'

/** 只生成源码，不取得或安装活动运行时。 */
export const cssModuleServices = {
  createRuntimeModuleSource: createLocalCssModuleSource
} as const

export type CssModuleServices = typeof cssModuleServices
