import { readJson, writeJson } from './fs-util'

/** Encrypts/decrypts secrets; the Electron main process supplies an OS-keychain-backed cipher. */
export interface Cipher {
  readonly backend: 'os-keychain' | 'basic-text' | 'unavailable'
  encrypt(plain: string): Buffer
  decrypt(data: Buffer): string
}

export interface SecretStore {
  has(id: string): Promise<boolean>
  get(id: string): Promise<string | undefined>
  set(id: string, secret: string): Promise<void>
  delete(id: string): Promise<void>
  readonly backend: Cipher['backend']
}

/** Secrets live in their own file, separate from provider config, encrypted per entry. */
export class FileSecretStore implements SecretStore {
  private cache: Record<string, string> | undefined

  constructor(
    private readonly file: string,
    private readonly cipher: Cipher
  ) {}

  get backend(): Cipher['backend'] {
    return this.cipher.backend
  }

  private async load(): Promise<Record<string, string>> {
    this.cache ??= (await readJson<Record<string, string>>(this.file)) ?? {}
    return this.cache
  }

  async has(id: string): Promise<boolean> {
    return id in (await this.load())
  }

  async get(id: string): Promise<string | undefined> {
    const entry = (await this.load())[id]
    if (entry === undefined) return undefined
    try {
      return this.cipher.decrypt(Buffer.from(entry, 'base64'))
    } catch {
      return undefined // keychain changed or data corrupted: treat as missing
    }
  }

  async set(id: string, secret: string): Promise<void> {
    if (this.cipher.backend === 'unavailable')
      throw new Error('Secure storage is unavailable on this system, so the key cannot be saved.')
    const entries = await this.load()
    entries[id] = this.cipher.encrypt(secret).toString('base64')
    await writeJson(this.file, entries)
  }

  async delete(id: string): Promise<void> {
    const entries = await this.load()
    if (!(id in entries)) return
    delete entries[id]
    await writeJson(this.file, entries)
  }
}
