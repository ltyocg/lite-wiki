const previewErrorBoundaries = new WeakSet<object>()

export function registerPreviewErrorBoundary(boundary: object | null): void {
  if (boundary) previewErrorBoundaries.add(boundary)
}

export function unregisterPreviewErrorBoundary(boundary: object | null): void {
  if (boundary) previewErrorBoundaries.delete(boundary)
}

export function isPreviewErrorBoundary(boundary: object | null | undefined): boolean {
  return boundary !== null && boundary !== undefined && previewErrorBoundaries.has(boundary)
}
