import { webcrypto } from 'node:crypto'
import { afterEach, expect, test, vi } from 'vitest'
import { decryptVault, encryptVault } from './crypto.ts'

afterEach(() => vi.unstubAllGlobals())

test('用口令加解密文本，返回的门封不包含明文', async () => {
  const plaintext = '机密文档 <script> "引号" 😀\n'.repeat(2000)
  const envelope = await encryptVault(plaintext, '正确口令')
  expect(JSON.parse(envelope)).toMatchObject({ version: 1, kdf: 'PBKDF2-SHA-256', cipher: 'AES-256-GCM' })
  expect(envelope).not.toContain('机密文档')
  await expect(decryptVault(envelope, '正确口令')).resolves.toBe(plaintext)
})

test('口令错误、门封被改动或格式无效时拒绝打开', async () => {
  const envelope = await encryptVault('机密文档', '正确口令')
  await expect(decryptVault(envelope, '错误口令'), '口令错误').rejects.toMatchObject({ code: 'wrongPassword' })

  const tampered = JSON.parse(envelope) as Record<string, unknown>
  tampered.iterations = 1
  await expect(decryptVault(JSON.stringify(tampered), '正确口令'), '改动头部参数').rejects.toMatchObject({
    code: 'wrongPassword'
  })

  const swapped = JSON.parse(envelope) as Record<string, unknown>
  swapped.ciphertext = (swapped.ciphertext as string).replace(/[A-Za-z]/g, (character) =>
    character === 'A' ? 'B' : 'A'
  )
  await expect(decryptVault(JSON.stringify(swapped), '正确口令'), '改动密文').rejects.toMatchObject({
    code: 'wrongPassword'
  })

  for (const invalid of ['{', 'null', '{}', JSON.stringify({ ...tampered, salt: '不是 base64' })])
    await expect(decryptVault(invalid, '正确口令'), invalid).rejects.toMatchObject({ code: 'invalid' })
})

test('环境没有 Web Crypto 时报告不支持', async () => {
  vi.stubGlobal('crypto', { getRandomValues: webcrypto.getRandomValues.bind(webcrypto) })
  await expect(encryptVault('机密文档', '口令')).rejects.toMatchObject({ code: 'unsupported' })
})
