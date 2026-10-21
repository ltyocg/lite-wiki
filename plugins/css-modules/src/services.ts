import { createLocalCssModule, createLocalCssModuleSource } from './runtime-css-module.ts'

export const cssModuleServices = {
  createModule: createLocalCssModule,
  createRuntimeModuleSource: createLocalCssModuleSource,
} as const

export type CssModuleServices = typeof cssModuleServices
