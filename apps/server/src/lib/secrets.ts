import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

export interface Secrets {
  cookieSecret: string
  createdAt: string
}

/** Generated on first run and stored in the data folder (spec 9). */
export async function loadSecrets(dataDir: string): Promise<Secrets> {
  const file = path.join(dataDir, 'secrets.json')
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as Secrets
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
  }
  await fs.mkdir(dataDir, { recursive: true })
  const secrets: Secrets = {
    cookieSecret: randomBytes(48).toString('base64url'),
    createdAt: new Date().toISOString(),
  }
  await fs
    .writeFile(file, JSON.stringify(secrets, null, 2), {
      mode: 0o600,
      flag: 'wx',
    })
    .catch(async (err) => {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    })
  return JSON.parse(await fs.readFile(file, 'utf8')) as Secrets
}
