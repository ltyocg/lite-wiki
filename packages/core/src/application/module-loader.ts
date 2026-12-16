import type { RuntimeModuleLoader } from '@lite-wiki/runtime'
import type { ApplicationModuleLoader } from './contracts.ts'

export function createApplicationModuleLoader(loader: RuntimeModuleLoader): ApplicationModuleLoader {
  const access: ApplicationModuleLoader = {
    createScope(catalog) {
      const scope = loader.createScope(catalog)
      return Object.freeze({
        import: (specifier: string) => scope.import(specifier),
        close: () => scope.close()
      })
    }
  }
  return Object.freeze(access)
}
