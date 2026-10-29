const localStyleSuffix = '.module.css'

/** 创建组件资源 ID；ResourceId 中的斜杠只是名称的一部分，不产生目录资源。 */
export function createComponentPath(resourceId: string): string {
  const value = resourceId.trim()
  assertComponentResourceId(value)
  return value
}

export function createLocalComponentFilePath(resourceId: string): string {
  return getComponentRelativePath(resourceId)
}

/** 创建 CSS Module 资源 ID；ResourceId 中的斜杠只是名称的一部分。 */
export function createLocalStylePath(resourceId: string): string {
  const value = resourceId.trim()
  assertStyleResourceId(value)
  return value
}

export function parseLocalComponentFilePath(value: string): { path: string; relativePath: string } | null {
  return parseComponentReference(value)
}

export function parseLocalStyleFilePath(value: string): { path: string; relativePath: string } | null {
  return parseStyleReference(value)
}

export function parseComponentReference(value: string): { path: string; relativePath: string } | null {
  try {
    const path = createComponentPath(value)
    return { path, relativePath: path }
  } catch {
    return null
  }
}

export function parseStyleReference(value: string): { path: string; relativePath: string } | null {
  try {
    const path = createLocalStylePath(value)
    return { path, relativePath: path }
  } catch {
    return null
  }
}

export function getComponentFileName(resourceId: string): string {
  return getComponentRelativePath(resourceId).split('/').at(-1) ?? 'Component.tsx'
}

export function createUniqueComponentPath(
  knownPaths: Iterable<string>,
  preferredTitle: string,
  extension: '.jsx' | '.tsx' = '.tsx'
): string {
  const existingPaths = new Set(knownPaths)
  const baseName = sanitizeComponentFileStem(preferredTitle) || 'Component'
  let candidate = `${baseName}${extension}`
  let index = 2
  while (existingPaths.has(createComponentPath(candidate))) {
    candidate = `${baseName}-${index}${extension}`
    index += 1
  }
  return createComponentPath(candidate)
}

export function getComponentRelativePath(resourceId: string): string {
  assertComponentResourceId(resourceId)
  return resourceId
}

function assertComponentResourceId(value: string): void {
  if (value === '') throw new Error('组件资源名称不能为空。')
  if (/[\r\n]/.test(value)) throw new Error(`组件资源名称不能包含换行：${value}`)
  if (!/\.(jsx|tsx)$/i.test(value)) throw new Error(`组件资源名称必须以 .jsx 或 .tsx 结尾：${value}`)
}

function assertStyleResourceId(value: string): void {
  if (value === '') throw new Error('样式资源名称不能为空。')
  if (/[\r\n]/.test(value)) throw new Error(`样式资源名称不能包含换行：${value}`)
  if (!value.endsWith(localStyleSuffix)) throw new Error(`样式资源名称必须以 ${localStyleSuffix} 结尾：${value}`)
}

function sanitizeComponentFileStem(value: string): string {
  const compactValue = value.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  if (compactValue === '') return ''
  const words = compactValue.split(/\s+/)
  const asciiWords = words.map((word) => word.replace(/[^A-Za-z0-9]/g, '')).filter((word) => word !== '')
  if (asciiWords.length === 0) return ''
  return asciiWords.map((word) => word.slice(0, 1).toUpperCase() + word.slice(1)).join('')
}
