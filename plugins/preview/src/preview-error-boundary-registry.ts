const mdxPreviewErrorBoundaries = new WeakSet<object>()

export function registerMdxPreviewErrorBoundary(boundary: object | null): void {
  if (boundary) mdxPreviewErrorBoundaries.add(boundary)
}

export function unregisterMdxPreviewErrorBoundary(boundary: object | null): void {
  if (boundary) mdxPreviewErrorBoundaries.delete(boundary)
}

export function isMdxPreviewErrorBoundary(boundary: object | null | undefined): boolean {
  return boundary !== null && boundary !== undefined && mdxPreviewErrorBoundaries.has(boundary)
}
