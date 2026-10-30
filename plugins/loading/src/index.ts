import { definePlugin } from '@lite-wiki/core'

export default definePlugin({
  activate(context) {
    const application = context.application
    const style = application.document.createElement('style')
    style.textContent = 'body #lite-wiki-loading { display: none; }'
    const unsubscribe = application.onReady(() => application.document.body.append(style), { signal: context.signal })
    const dispose = () => {
      unsubscribe()
      style.remove()
    }
    context.signal.addEventListener('abort', dispose, { once: true })
    return { dispose }
  },
})
