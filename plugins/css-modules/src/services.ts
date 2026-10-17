import { createLocalCssModule, createLocalCssModuleSource } from './runtime-css-module.ts'

export const cssModuleServicesContributionKey = 'css-modules.services'

export type CssModuleServices = {
  createModule(cssText: string, modulePath: string): Record<string, string>
  createRuntimeModuleSource(cssText: string, modulePath: string): string
}

export const cssModuleServices: CssModuleServices = {
  createModule: createLocalCssModule,
  createRuntimeModuleSource: createLocalCssModuleSource,
}
