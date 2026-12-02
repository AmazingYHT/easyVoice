/** Split long text into upstream-sized chunks, preferring sentence boundaries. */
export function splitText(text: string, maxChars: number): string[] {
  const cleaned = text.replace(/\r\n/g, '\n').trim()
  if (!cleaned) return []
  const max = Math.max(200, maxChars)
  if (cleaned.length <= max) return [cleaned]

  const parts = cleaned.split(/(?<=[。！？!?；;…\n])/)
  const chunks: string[] = []
  let buffer = ''

  const flush = () => {
    if (buffer.trim()) chunks.push(buffer.trim())
    buffer = ''
  }

  for (const part of parts) {
    if (!part) continue
    if (buffer.length + part.length <= max) {
      buffer += part
      continue
    }
    flush()
    if (part.length <= max) {
      buffer = part
      continue
    }
    for (let i = 0; i < part.length; i += max) {
      const piece = part.slice(i, i + max).trim()
      if (piece) chunks.push(piece)
    }
  }
  flush()
  return chunks
}
