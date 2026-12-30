/**
 * Lightweight ID3v2 tag parser for extracting title, artist, and embedded album artwork (APIC)
 * directly from user-imported MP3 ArrayBuffers.
 */
export interface ParsedAudioMeta {
  title?: string
  artist?: string
  coverDataUrl?: string
}

function readSyncSafeInt(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] & 0x7f) << 21) |
    ((bytes[offset + 1] & 0x7f) << 14) |
    ((bytes[offset + 2] & 0x7f) << 7) |
    (bytes[offset + 3] & 0x7f)
  )
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  )
}

function decodeTextFrame(data: Uint8Array): string {
  if (data.length <= 1) return ''
  const encoding = data[0]
  const body = data.subarray(1)
  try {
    if (encoding === 0) {
      return new TextDecoder('iso-8859-1').decode(body).replace(/\0/g, '').trim()
    }
    if (encoding === 1) {
      return new TextDecoder('utf-16').decode(body).replace(/\0/g, '').trim()
    }
    if (encoding === 2) {
      return new TextDecoder('utf-16be').decode(body).replace(/\0/g, '').trim()
    }
    return new TextDecoder('utf-8').decode(body).replace(/\0/g, '').trim()
  } catch {
    return ''
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

export function parseId3Metadata(buffer: ArrayBuffer): ParsedAudioMeta {
  const bytes = new Uint8Array(buffer)
  if (
    bytes.length < 10 ||
    bytes[0] !== 0x49 || // I
    bytes[1] !== 0x44 || // D
    bytes[2] !== 0x33    // 3
  ) {
    return {}
  }

  const version = bytes[3]
  if (version !== 3 && version !== 4) {
    return {}
  }

  const tagSize = readSyncSafeInt(bytes, 6)
  const end = Math.min(bytes.length, 10 + tagSize)
  const result: ParsedAudioMeta = {}

  let pos = 10
  while (pos + 10 <= end) {
    if (bytes[pos] === 0) break
    const frameId = String.fromCharCode(
      bytes[pos],
      bytes[pos + 1],
      bytes[pos + 2],
      bytes[pos + 3],
    )
    const frameSize =
      version === 4 ? readSyncSafeInt(bytes, pos + 4) : readUint32BE(bytes, pos + 4)
    if (frameSize <= 0 || pos + 10 + frameSize > end) break

    const payload = bytes.subarray(pos + 10, pos + 10 + frameSize)

    if (frameId === 'TIT2' && !result.title) {
      const t = decodeTextFrame(payload)
      if (t) result.title = t
    } else if (frameId === 'TPE1' && !result.artist) {
      const a = decodeTextFrame(payload)
      if (a) result.artist = a
    } else if (frameId === 'APIC' && !result.coverDataUrl && payload.length > 16) {
      try {
        const encoding = payload[0]
        let cursor = 1
        let mimeEnd = cursor
        while (mimeEnd < payload.length && payload[mimeEnd] !== 0) mimeEnd++
        const mime =
          new TextDecoder('ascii')
            .decode(payload.subarray(cursor, mimeEnd))
            .trim() || 'image/jpeg'
        cursor = mimeEnd + 2 // skip null + picture type byte

        // Skip description string
        if (encoding === 1 || encoding === 2) {
          while (cursor + 1 < payload.length && !(payload[cursor] === 0 && payload[cursor + 1] === 0)) {
            cursor += 2
          }
          cursor += 2
        } else {
          while (cursor < payload.length && payload[cursor] !== 0) cursor++
          cursor += 1
        }

        if (cursor < payload.length && payload.length - cursor < 3_500_000) {
          const imgBytes = payload.subarray(cursor)
          result.coverDataUrl = `data:${mime};base64,${bytesToBase64(imgBytes)}`
        }
      } catch {
        // ignore malformed cover frames
      }
    }

    pos += 10 + frameSize
  }

  return result
}

export function parseFilenameMeta(rawName: string): { title: string; artist: string } {
  const clean = rawName
    .replace(/\.[^/.]+$/, '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  const sepIdx = clean.indexOf(' - ')
  if (sepIdx > 0 && sepIdx < clean.length - 3) {
    return {
      artist: clean.slice(0, sepIdx).trim(),
      title: clean.slice(sepIdx + 3).trim(),
    }
  }
  return {
    title: clean || 'Untitled Track',
    artist: 'Custom Library',
  }
}
