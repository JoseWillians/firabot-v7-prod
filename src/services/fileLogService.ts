import { mkdir, rename, stat, appendFile } from 'node:fs/promises'
import { dirname } from 'node:path'

const pendingWrites = new Map<string, Promise<void>>()

/**
 * Grava uma linha JSONL com rotação simples por tamanho máximo (mantendo arquivo .1).
 * Erros de escrita em disco são isolados pelo chamador para nunca derrubar o bot.
 */
export async function appendRotatingJsonLog(
  filePath: string,
  entry: Record<string, unknown>,
  maxBytes = 5 * 1024 * 1024
): Promise<void> {
  if (!filePath.trim()) return

  const previous = pendingWrites.get(filePath) ?? Promise.resolve()
  const writeTask = previous
    .catch(() => {})
    .then(async () => {
      await mkdir(dirname(filePath), { recursive: true })
      const currentStats = await stat(filePath).catch(() => null)
      if (currentStats && currentStats.size >= maxBytes) {
        await rename(filePath, `${filePath}.1`).catch(() => {})
      }
      await appendFile(filePath, `${JSON.stringify(entry)}\n`, 'utf8')
    })

  pendingWrites.set(filePath, writeTask)
  try {
    await writeTask
  } finally {
    if (pendingWrites.get(filePath) === writeTask) {
      pendingWrites.delete(filePath)
    }
  }
}

export function persistLogEntryBestEffort(filePath: string, entry: Record<string, unknown>, maxSizeMb = 5): void {
  if (!filePath.trim()) return
  const maxBytes = Math.max(1, maxSizeMb) * 1024 * 1024
  void appendRotatingJsonLog(filePath, entry, maxBytes).catch(() => {})
}
