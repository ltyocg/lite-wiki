import { createPluginPackageManager, type Translate } from '@lite-wiki/core'
import { useApplicationHost } from '@lite-wiki/react/hooks'
import { useState } from 'react'
import { formatError } from './content.ts'
import styles from './optional-plugins.module.css'

export type OptionalPlugin = { id: string; state: 'enabled' | 'disabled' | 'missing' }

/** 插件组合变化会重挂载；编辑期间不改组合，安装失败也不标记为待下载。 */
export function OptionalPlugins({
  plugins,
  blocked,
  t,
  onChange
}: {
  plugins: readonly OptionalPlugin[]
  blocked: boolean
  t: Translate
  onChange(): void
}) {
  const { resourceStore } = useApplicationHost()
  const packages = createPluginPackageManager(resourceStore)
  const [error, setError] = useState('')
  const [reading, setReading] = useState(false)
  const change = (action: () => void) => {
    try {
      action()
      setError('')
      onChange()
    } catch (failure) {
      setError(formatError(failure, t))
    }
  }
  const install = async (id: string, input: HTMLInputElement) => {
    const file = input.files?.[0]
    if (!file) return
    setReading(true)
    try {
      const text = await file.text()
      if (!input.isConnected || input.closest('fieldset')?.disabled) return
      change(() => packages.install(JSON.parse(text), { enabled: true, expectedId: id }))
    } catch (failure) {
      if (input.isConnected) setError(formatError(failure, t))
    } finally {
      input.value = ''
      if (input.isConnected) setReading(false)
    }
  }

  return (
    <details className={styles.root}>
      <summary>{t('plugins.title')}</summary>
      <div className={styles.panel}>
        <p>{t(blocked ? 'plugins.finishEditing' : 'plugins.hint')}</p>
        <fieldset disabled={blocked}>
          <legend>{t('plugins.title')}</legend>
          {plugins.map(({ id, state }) => (
            <div key={id}>
              <strong>{id}</strong> · {t(`plugins.${state}`)}
              {state === 'missing' ? (
                <label>
                  {t('plugins.install')}{' '}
                  <input
                    type="file"
                    accept=".json,application/json"
                    disabled={reading}
                    onChange={(event) => void install(id, event.currentTarget)}
                  />
                </label>
              ) : (
                <div>
                  <button
                    type="button"
                    disabled={reading}
                    onClick={() => change(() => packages.setEnabled([id], state === 'disabled'))}
                  >
                    {t(state === 'disabled' ? 'plugins.enable' : 'plugins.disable')}
                  </button>{' '}
                  <button
                    type="button"
                    disabled={reading}
                    onClick={() => {
                      if (window.confirm(t('plugins.confirmUninstall', { id }))) change(() => packages.uninstall(id))
                    }}
                  >
                    {t('plugins.uninstall')}
                  </button>
                </div>
              )}
            </div>
          ))}
        </fieldset>
        {error && <p role="alert">{error}</p>}
      </div>
    </details>
  )
}
