/** 门封头部：固定字段的序列化结果同时作为 AES-GCM 的附加认证数据，参数被改动后解密失败。 */
type VaultHeader = {
  version: 1
  kdf: 'PBKDF2-SHA-256'
  iterations: number
  cipher: 'AES-256-GCM'
  salt: string
  iv: string
}

type VaultEnvelope = VaultHeader & { ciphertext: string }

export type VaultErrorCode = 'unsupported' | 'invalid' | 'wrongPassword'

/** 打开门封前检查门封格式和当前页面的 Web Crypto；不合格时抛出对应的 VaultError。 */
export const assertVaultCanOpen = (envelopeText: string): void => {
  parseEnvelope(envelopeText)
  requireSubtle()
}

export class VaultError extends Error {
  readonly code: VaultErrorCode

  constructor(code: VaultErrorCode) {
    super(`Wiki vault error: ${code}`)
    this.name = 'VaultError'
    this.code = code
  }
}

/** OWASP 对 PBKDF2-SHA-256 推荐的最低迭代次数；同时写入头部，之后可以提高。 */
const defaultIterations = 600_000
const saltLength = 16
const ivLength = 12
const base64Pattern = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })

/** 用口令加密一段文本，返回可写入资源的门封 JSON。 */
export const encryptVault = async (plaintext: string, password: string): Promise<string> => {
  const subtle = requireSubtle()
  const salt = crypto.getRandomValues(new Uint8Array(saltLength))
  const iv = crypto.getRandomValues(new Uint8Array(ivLength))
  const key = await deriveKey(subtle, password, salt, defaultIterations)
  const header: VaultHeader = {
    version: 1,
    kdf: 'PBKDF2-SHA-256',
    iterations: defaultIterations,
    cipher: 'AES-256-GCM',
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv)
  }
  const ciphertext = await subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(headerText(header)) },
    key,
    encoder.encode(plaintext)
  )
  const envelope: VaultEnvelope = { ...header, ciphertext: bytesToBase64(new Uint8Array(ciphertext)) }
  return JSON.stringify(envelope)
}

/** 用口令打开门封；口令错误或内容被改动时抛出 `wrongPassword`。 */
export const decryptVault = async (envelopeText: string, password: string): Promise<string> => {
  const envelope = parseEnvelope(envelopeText)
  const subtle = requireSubtle()
  const key = await deriveKey(subtle, password, base64ToBytes(envelope.salt), envelope.iterations)
  let plaintext: ArrayBuffer
  try {
    plaintext = await subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: base64ToBytes(envelope.iv),
        additionalData: encoder.encode(headerText(envelope))
      },
      key,
      base64ToBytes(envelope.ciphertext)
    )
  } catch {
    throw new VaultError('wrongPassword')
  }
  return decoder.decode(plaintext)
}

function requireSubtle(): SubtleCrypto {
  // Web Crypto 只在安全上下文提供：HTTPS 或直接打开本地文件。
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new VaultError('unsupported')
  return subtle
}

async function deriveKey(
  subtle: SubtleCrypto,
  password: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number
): Promise<CryptoKey> {
  const material = await subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey'])
  return subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  )
}

function parseEnvelope(value: string): VaultEnvelope {
  const envelope = tryParseJson(value) as Partial<VaultEnvelope> | null
  const { iterations, salt, iv, ciphertext } = envelope ?? {}
  if (
    envelope?.version !== 1 ||
    envelope.kdf !== 'PBKDF2-SHA-256' ||
    envelope.cipher !== 'AES-256-GCM' ||
    typeof iterations !== 'number' ||
    !Number.isSafeInteger(iterations) ||
    iterations < 1 ||
    !isBase64(salt) ||
    !isBase64(iv) ||
    !isBase64(ciphertext)
  )
    throw new VaultError('invalid')
  return envelope as VaultEnvelope
}

const tryParseJson = (value: string): unknown => {
  try {
    return JSON.parse(value)
  } catch {
    // 非法 JSON 与缺字段同样视为无效门封。
    return null
  }
}

function isBase64(value: unknown): value is string {
  return typeof value === 'string' && value.length % 4 === 0 && base64Pattern.test(value)
}

function headerText(header: VaultHeader): string {
  // 用数组序列化，不依赖对象属性的书写顺序。
  return JSON.stringify([header.version, header.kdf, header.iterations, header.cipher, header.salt, header.iv])
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  // 分块转换，避免展开大数组超出调用栈。
  for (let offset = 0; offset < bytes.length; offset += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  return btoa(binary)
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value)
  return Uint8Array.from(binary, (character) => character.charCodeAt(0))
}
