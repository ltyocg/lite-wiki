const base62Alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const wikiEntityIdByteLength = 16

/**
 * 生成 22 位 base62 条目 id。
 * 128 位随机熵与 UUID v4 相同（62^22 > 2^128），仅编码更紧凑。
 */
export function createWikiEntityId(): string {
  const bytes = new Uint8Array(wikiEntityIdByteLength)
  globalThis.crypto?.getRandomValues?.(bytes)
  if (bytes.every((byte) => byte === 0)) {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256)
    }
  }
  return encodeWikiEntityId(bytes)
}

/** 把 16 字节确定性编码为条目 id，供构建脚本从内容路径派生稳定 id。 */
export function encodeWikiEntityId(bytes: Uint8Array): string {
  if (bytes.length !== wikiEntityIdByteLength) {
    throw new Error(`Entity id requires ${wikiEntityIdByteLength} bytes, received ${bytes.length}.`)
  }
  let value = 0n
  for (const byte of bytes) value = (value << 8n) | BigInt(byte)
  let encoded = ''
  while (value > 0n) {
    encoded = base62Alphabet[Number(value % 62n)] + encoded
    value /= 62n
  }
  return encoded.padStart(22, '0')
}
