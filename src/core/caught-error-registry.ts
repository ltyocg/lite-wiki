const mdxPreviewErrorBoundaries = new WeakSet<object>()

export function registerMdxPreviewErrorBoundary(boundary: object | null) {
  if (!boundary) return

  mdxPreviewErrorBoundaries.add(boundary)
}

export function unregisterMdxPreviewErrorBoundary(boundary: object | null) {
  if (!boundary) return

  mdxPreviewErrorBoundaries.delete(boundary)
}

export function isMdxPreviewErrorBoundary(boundary: object | null | undefined) {
  if (!boundary) return false

  return mdxPreviewErrorBoundaries.has(boundary)
}
