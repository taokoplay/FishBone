import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

interface SafeStorageLike {
  isEncryptionAvailable(): boolean
  encryptString(plainText: string): Buffer
  decryptString(encrypted: Buffer): string
}

export interface DiscoveryAccountCipher {
  seal(plaintext: string): string
  unseal(ciphertext: string): string
  /** True when the OS keychain-backed Electron safeStorage is in use. */
  secure: boolean
}

function localCipher(dir: string) {
  const file = path.join(dir, 'discovery-accounts.key')
  function readKey(): Buffer {
    try {
      const key = fs.readFileSync(file)
      if (key.length === 32) return key
    } catch { /* first use creates the key */ }
    fs.mkdirSync(dir, { recursive: true })
    const key = randomBytes(32)
    fs.writeFileSync(file, key, { mode: 0o600 })
    try { fs.chmodSync(file, 0o600) } catch { /* Windows does not expose POSIX modes. */ }
    return key
  }
  let key: Buffer | undefined
  const getKey = () => key ??= readKey()
  return {
    seal(value: string): string {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', getKey(), iv)
      const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
      return `l1:${iv.toString('base64')}.${cipher.getAuthTag().toString('base64')}.${data.toString('base64')}`
    },
    unseal(value: string): string {
      const [ivText, tagText, dataText] = value.slice(3).split('.')
      if (!ivText || !tagText || !dataText) throw new Error('无效的账号密文')
      const decipher = createDecipheriv('aes-256-gcm', getKey(), Buffer.from(ivText, 'base64'))
      decipher.setAuthTag(Buffer.from(tagText, 'base64'))
      return Buffer.concat([decipher.update(Buffer.from(dataText, 'base64')), decipher.final()]).toString('utf8')
    },
  }
}

/**
 * Prefer Electron safeStorage. Packaged builds and signed development builds use the OS keychain.
 * When a keychain is unavailable (temporary profiles / headless test profiles), encrypt with a
 * per-profile 0600 key file so credentials are never stored in plaintext.
 */
export function createDiscoveryAccountCipher(dir: string, safeStorage: SafeStorageLike): DiscoveryAccountCipher {
  let system: boolean | undefined
  const available = () => {
    if (system === undefined) {
      try { system = safeStorage.isEncryptionAvailable() } catch { system = false }
    }
    return system
  }
  const fallback = localCipher(dir)
  return {
    get secure() { return available() },
    seal(plaintext: string): string {
      if (available()) {
        try { return 's1:' + safeStorage.encryptString(plaintext).toString('base64') }
        catch { /* fall through to local encryption */ }
      }
      return fallback.seal(plaintext)
    },
    unseal(ciphertext: string): string {
      if (ciphertext.startsWith('s1:')) {
        if (!available()) throw new Error('系统安全存储不可用，无法读取该账号凭据')
        return safeStorage.decryptString(Buffer.from(ciphertext.slice(3), 'base64'))
      }
      if (ciphertext.startsWith('l1:')) return fallback.unseal(ciphertext)
      throw new Error('无效的账号密文格式')
    },
  }
}
