import {
  DEFAULT_SETTINGS,
  type PatternStyle,
  type PersistedStore,
  type PlayerSettings,
  type ScoreRecord,
  type SongItem,
} from '../types/game'
import { BUILTIN_TRACK_SPECS } from '../audio/demoSynth'
import { audioManager } from '../audio/audioManager'
import {
  buildAllChartSummaries,
  buildBeatGridSummaries,
} from '../audio/chartGenerator'
import { parseFilenameMeta, parseId3Metadata } from '../audio/id3Parser'

const LOCAL_STORAGE_KEY = 'eternal_rhythm_store_v1'
const IDB_NAME = 'eternal_audio_db'
const IDB_STORE = 'audio_blobs'

function openAudioDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE)
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function saveBrowserAudioBlob(key: string, data: ArrayBuffer): Promise<void> {
  const db = await openAudioDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite')
    tx.objectStore(IDB_STORE).put(data, key)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

async function readBrowserAudioBlob(key: string): Promise<ArrayBuffer | null> {
  const db = await openAudioDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly')
    const req = tx.objectStore(IDB_STORE).get(key)
    req.onsuccess = () => resolve((req.result as ArrayBuffer | undefined) ?? null)
    req.onerror = () => reject(req.error)
  })
}

async function deleteBrowserAudioBlob(key: string): Promise<void> {
  const db = await openAudioDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite')
    tx.objectStore(IDB_STORE).delete(key)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

export async function loadPersistedStore(): Promise<PersistedStore> {
  let raw: PersistedStore | null = null
  if (window.eternalDesktop) {
    raw = await window.eternalDesktop.loadStore()
  } else {
    try {
      const str = localStorage.getItem(LOCAL_STORAGE_KEY)
      if (str) raw = JSON.parse(str) as PersistedStore
    } catch {
      raw = null
    }
  }

  return {
    customSongs: raw?.customSongs ?? [],
    records: raw?.records ?? {},
    settings: {
      ...DEFAULT_SETTINGS,
      ...(raw?.settings ?? {}),
    },
  }
}

export async function savePersistedStore(store: PersistedStore): Promise<void> {
  if (window.eternalDesktop) {
    await window.eternalDesktop.saveStore(store)
  } else {
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(store))
    } catch (err) {
      console.warn('Could not persist store to localStorage:', err)
    }
  }
}

/**
 * Generates and caches the 3 built-in showcase songs using our real DSP chart analyzer.
 */
export function buildBuiltinSongs(): SongItem[] {
  return BUILTIN_TRACK_SPECS.map((spec, idx) => {
    const buffer = audioManager.ensureBuiltinBuffer(spec.id)!
    const analysis = audioManager.ensureAnalysis(spec.id, buffer)
    const summaries = buildAllChartSummaries(analysis)

    return {
      id: spec.id,
      title: spec.title,
      artist: spec.artist,
      genre: spec.genre,
      bpm: spec.bpm, // exact spec BPM for built-ins
      beatOffset: analysis.beatOffset,
      duration: buffer.duration,
      source: 'builtin',
      coverUrl: spec.coverUrl,
      accentHue: spec.accentHue,
      waveform: analysis.waveform,
      addedAt: idx + 1,
      summaries,
    }
  })
}

function hashStringToHue(str: string): number {
  let h = 0
  for (let i = 0; i < str.length; i++) {
    h = (h * 31 + str.charCodeAt(i)) % 360
  }
  // Keep hues inside refined cyan / teal / amber / coral spectrum (avoid cliché purple 255-315)
  const palette = [188, 198, 174, 36, 26, 352, 208, 44]
  return palette[Math.abs(h) % palette.length]
}

/**
 * Imports a File (from drag-and-drop or <input type="file">), persists its audio,
 * decodes + analyzes BPM/onsets, and creates a ready-to-play SongItem.
 */
export async function importAudioFile(file: File): Promise<SongItem> {
  const arrayBuffer = await file.arrayBuffer()
  const bytes = new Uint8Array(arrayBuffer)
  const id3 = parseId3Metadata(arrayBuffer)
  const fallbackMeta = parseFilenameMeta(file.name)

  let id = `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
  let storedFileName = `${id}-${file.name}`

  if (window.eternalDesktop) {
    const saved = await window.eternalDesktop.saveDroppedAudio({
      name: file.name,
      bytes,
    })
    id = saved.id
    storedFileName = saved.storedFileName
  } else {
    await saveBrowserAudioBlob(storedFileName, arrayBuffer)
  }

  return analyzeAndBuildCustomSong({
    id,
    storedFileName,
    title: id3.title || fallbackMeta.title,
    artist: id3.artist || fallbackMeta.artist,
    coverUrl: id3.coverDataUrl,
    arrayBuffer,
  })
}

/**
 * Imports files chosen via native Electron file dialog.
 */
export async function importViaDesktopDialog(): Promise<SongItem[]> {
  if (!window.eternalDesktop) return []
  const picked = await window.eternalDesktop.pickAudioFiles()
  const songs: SongItem[] = []

  for (const item of picked) {
    const bytes = await window.eternalDesktop.readAudio(item.storedFileName)
    const arrayBuffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer
    const id3 = parseId3Metadata(arrayBuffer)
    const fallbackMeta = parseFilenameMeta(item.originalName)

    const song = await analyzeAndBuildCustomSong({
      id: item.id,
      storedFileName: item.storedFileName,
      title: id3.title || fallbackMeta.title,
      artist: id3.artist || fallbackMeta.artist,
      coverUrl: id3.coverDataUrl,
      arrayBuffer,
    })
    songs.push(song)
  }

  return songs
}

async function analyzeAndBuildCustomSong(params: {
  id: string
  storedFileName: string
  title: string
  artist: string
  coverUrl?: string
  arrayBuffer: ArrayBuffer
}): Promise<SongItem> {
  const audioBuffer = await audioManager.decodeArrayBuffer(params.arrayBuffer)
  audioManager.setCachedBuffer(params.id, audioBuffer)
  const analysis = audioManager.ensureAnalysis(params.id, audioBuffer)
  const summaries = buildAllChartSummaries(analysis)

  return {
    id: params.id,
    title: params.title,
    artist: params.artist,
    genre: 'Custom Track',
    bpm: analysis.bpm,
    beatOffset: analysis.beatOffset,
    duration: audioBuffer.duration,
    source: 'custom',
    storedFileName: params.storedFileName,
    coverUrl: params.coverUrl,
    accentHue: hashStringToHue(params.title + params.artist),
    waveform: analysis.waveform,
    addedAt: Date.now(),
    summaries,
  }
}

/**
 * Loads AudioBuffer for any song (builtin or custom persisted on disk / IndexedDB).
 */
export async function loadSongAudioBuffer(song: SongItem): Promise<AudioBuffer> {
  const cached = audioManager.getCachedBuffer(song.id)
  if (cached) return cached

  if (song.source === 'builtin') {
    const buf = audioManager.ensureBuiltinBuffer(song.id)
    if (!buf) throw new Error(`Builtin song missing: ${song.id}`)
    return buf
  }

  if (!song.storedFileName) {
    throw new Error('Custom song is missing storedFileName')
  }

  let arrayBuffer: ArrayBuffer | null = null
  if (window.eternalDesktop) {
    const bytes = await window.eternalDesktop.readAudio(song.storedFileName)
    arrayBuffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer
  } else {
    arrayBuffer = await readBrowserAudioBlob(song.storedFileName)
  }

  if (!arrayBuffer) {
    throw new Error(`Audio file not found for ${song.title}`)
  }

  const decoded = await audioManager.decodeArrayBuffer(arrayBuffer)
  audioManager.setCachedBuffer(song.id, decoded)
  return decoded
}

export function createYouTubeSongItem(params: {
  youtubeId: string
  title: string
  artist: string
  bpm: number
  beatOffset: number
  duration: number
  coverUrl: string
  patternStyle: PatternStyle
}): SongItem {
  const safeBpm = Math.max(60, Math.min(240, Math.round(params.bpm)))
  const safeDuration = Math.max(30, Math.min(600, Math.round(params.duration)))
  const safeOffset = Math.max(0, Number(params.beatOffset.toFixed(3)))
  const id = `yt-${params.youtubeId}-${Date.now().toString(36)}`

  const summaries = buildBeatGridSummaries({
    seed: params.youtubeId,
    bpm: safeBpm,
    beatOffset: safeOffset,
    duration: safeDuration,
    patternStyle: params.patternStyle,
  })

  // Synthetic waveform placeholder for visual consistency
  const waveform = Array.from({ length: 64 }, (_, i) =>
    Number((0.35 + 0.55 * Math.abs(Math.sin(i * 0.45 + safeBpm))).toFixed(3)),
  )

  return {
    id,
    title: params.title.trim() || `YouTube Track (${params.youtubeId})`,
    artist: params.artist.trim() || 'YouTube',
    genre: 'YouTube BGA',
    bpm: safeBpm,
    beatOffset: safeOffset,
    duration: safeDuration,
    source: 'youtube',
    youtubeId: params.youtubeId,
    patternStyle: params.patternStyle,
    coverUrl: params.coverUrl,
    accentHue: hashStringToHue(params.title + params.youtubeId),
    waveform,
    addedAt: Date.now(),
    summaries,
  }
}

export async function removeCustomSongAudio(song: SongItem): Promise<void> {
  if (song.source !== 'custom' || !song.storedFileName) return
  if (window.eternalDesktop) {
    await window.eternalDesktop.deleteAudio(song.storedFileName)
  } else {
    await deleteBrowserAudioBlob(song.storedFileName)
  }
}

export type StorePatch = {
  customSongs?: SongItem[]
  records?: Record<string, ScoreRecord>
  settings?: PlayerSettings
}
