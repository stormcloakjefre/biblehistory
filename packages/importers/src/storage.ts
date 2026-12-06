/** Content-addressed file storage: sha256/ab/cd/<hash>. Files never change once written. */
import { createHash } from 'node:crypto';
import { mkdir, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export interface Stored {
  sha256: Buffer;
  storageKey: string;
  byteSize: number;
}

export const storageKeyFor = (hex: string) => `sha256/${hex.slice(0, 2)}/${hex.slice(2, 4)}/${hex}`;

export async function store(dir: string, bytes: Uint8Array): Promise<Stored> {
  const hash = createHash('sha256').update(bytes).digest();
  const storageKey = storageKeyFor(hash.toString('hex'));
  const path = join(dir, storageKey);
  const exists = await stat(path).then(
    () => true,
    () => false,
  );
  if (!exists) {
    await mkdir(dirname(path), { recursive: true });
    const tmp = `${path}.${process.pid}.tmp`;
    await writeFile(tmp, bytes, { mode: 0o444 });
    await rename(tmp, path);
  }
  return { sha256: hash, storageKey, byteSize: bytes.byteLength };
}
