export function createDocumentId(): string {
  const uuid = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  return `doc_${uuid.replaceAll('-', '')}`
}

export function assertDocumentId(value: unknown, context = '文档'): asserts value is string {
  if (typeof value !== 'string' || !/^doc_[A-Za-z0-9-]+$/.test(value)) {
    throw new Error(`${context} id 无效：${String(value)}`)
  }
}
