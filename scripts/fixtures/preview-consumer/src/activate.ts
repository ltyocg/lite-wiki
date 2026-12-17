import { createContentCompiler } from '@lite-wiki/content-compiler'
import { definePluginActivation } from '@lite-wiki/core'
import { createRecordCatalog } from '@lite-wiki/runtime'

export default definePluginActivation({
  activate({ pluginId, application, signal }) {
    application.onReady(
      () => {
        const { document, moduleLoader } = application
        const form = document.createElement('form')
        const input = document.createElement('input')
        input.value = 'offline preview'
        input.setAttribute('aria-label', 'Preview source')
        const button = document.createElement('button')
        button.textContent = 'Preview'
        const output = document.createElement('output')
        form.append(input, button, output)
        document.body.append(form)
        signal.addEventListener('abort', () => form.remove(), { once: true })
        const engine = createContentCompiler(application, { signal })
        form.addEventListener(
          'submit',
          async (event) => {
            event.preventDefault()
            button.disabled = true
            try {
              const result = await engine.compile({
                entry: { id: '$:/example/message', provider: pluginId },
                snapshots: { [pluginId]: input.value },
                hostModules: []
              })
              signal.throwIfAborted()
              const scope = moduleLoader.createScope(
                createRecordCatalog(
                  Object.values(result.modules).map(({ id, source }) => ({
                    id,
                    content: { mimeType: 'application/javascript', data: source }
                  }))
                )
              )
              try {
                output.value = String((await scope.import(result.current)).default)
              } finally {
                await scope.close()
              }
            } catch (error) {
              if (!signal.aborted) output.value = String(error)
            } finally {
              button.disabled = false
            }
          },
          { signal }
        )
      },
      { signal }
    )
  }
})
