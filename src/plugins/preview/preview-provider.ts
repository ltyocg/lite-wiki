import {compileEntityForPreview} from './document-module-runtime.tsx'

export type PreviewProvider = {
  compileEntityForPreview: typeof compileEntityForPreview
}

export function createPreviewProvider(): PreviewProvider {
  return { compileEntityForPreview }
}
