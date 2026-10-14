export interface LiteWikiComponent {
  createdAt?: string
  path: string
  previewSource?: string
  title?: string
  type: string
  text: string
  updatedAt?: string
}

export interface LiteWikiFile {
  createdAt?: string
  path: string
  type: string
  text: string
  updatedAt?: string
}

export type LiteWikiRuntime = {
  deleteFile(path: string): void
  openDocument(path: string): void
  listComponents(): LiteWikiComponent[]
  listFiles(prefix?: string): LiteWikiFile[]
  getComponent(path: string): LiteWikiComponent | null
  getFile(path: string): LiteWikiFile | null
  getText(path: string): string | null
  writeFile(file: LiteWikiFile): void
  watchFile(path: string, listener: () => void): () => void
  watchFiles(listener: () => void): () => void
}
