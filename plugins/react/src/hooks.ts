import type { ApplicationHost, ResourceListener, ResourceStore, StoreReader } from '@lite-wiki/core'
import { createContext, use, useCallback, useEffect, useEffectEvent, useMemo, useSyncExternalStore } from 'react'

export const ApplicationHostContext = createContext<ApplicationHost | null>(null)

/** 读取当前 React 子树的应用宿主；调用方必须位于 Provider 内。 */
export function useApplicationHost(): ApplicationHost {
  'use no memo'

  const application = use(ApplicationHostContext)
  if (!application) throw new Error('useApplicationHost must be used within an ApplicationHostContext provider.')
  return application
}

// 外部 Store 和本地化实例会原地更新，hooks 显式控制缓存和订阅时机。

/** 随生效资源或 Bundle 的变化重新读取；未变更时复用本次查询的结果。 */
export function useResourceSnapshot<T>(store: ResourceStore, read: (store: StoreReader) => T): T {
  'use no memo'

  const subscribe = useCallback((notify: () => void) => subscribeToResources(store, notify), [store])
  // Store 的读取返回副本，不能直接充当 useSyncExternalStore 所需的稳定快照。
  const getRevision = useCallback(() => store.revision, [store])
  const revision = useSyncExternalStore(subscribe, getRevision, getRevision)
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- 原地变更的 Store 由 revision 使查询缓存失效。
  return useMemo(() => read(store), [store, read, revision])
}

/** 订阅提交后的原始变更事件，回调变化不需要重建订阅。 */
export function useResourceChanges(store: StoreReader, listener: ResourceListener): void {
  'use no memo'

  const onChange = useEffectEvent(listener)
  useEffect(() => subscribeToResources(store, (event) => onChange(event)), [store])
}

/** 从宿主本地化实例获取当前语言和绑定到指定命名空间的翻译函数。 */
export function useTranslation(localization: ApplicationHost['localization'], namespace: string) {
  'use no memo'

  const subscribe = useCallback(
    (notify: () => void) => {
      localization.on('languageChanged', notify)
      return () => localization.off('languageChanged', notify)
    },
    [localization]
  )
  const getLanguage = useCallback(() => localization.language, [localization])
  const language = useSyncExternalStore(subscribe, getLanguage, getLanguage)
  return {
    language,
    t: useMemo(() => localization.getFixedT(language, namespace), [localization, language, namespace])
  }
}

function subscribeToResources(store: StoreReader, listener: ResourceListener): () => void {
  const controller = new AbortController()
  store.subscribe(listener, { signal: controller.signal })
  return () => controller.abort()
}
