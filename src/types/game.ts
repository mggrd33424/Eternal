export type KeyMode = '4B' | '6B'

export type Difficulty = 'NM' | 'HD' | 'MX' | 'SC'

export type JudgeType = 'MAX100' | 'MAX90' | 'MAX70' | 'MAX40' | 'BREAK'

export type Grade = 'S' | 'A' | 'B' | 'C' | 'F'

export type ClearBadge = 'PP' | 'MC' | 'CLEAR' | 'FAIL'

export interface Note {
  id: number
  lane: number
  /** Hit time in seconds from audio start */
  time: number
  /** 0 for tap note, >0 for long (hold) note in seconds */
  duration: number
  type: 'tap' | 'hold'
}

export interface ChartSummary {
  mode: KeyMode
  difficulty: Difficulty
  level: number
  noteCount: number
  longNoteCount: number
  avgNps: number
  peakNps: number
  densityProfile: number[]
}

export interface ChartData extends ChartSummary {
  notes: Note[]
}

export interface SongAnalysis {
  bpm: number
  beatOffset: number
  duration: number
  waveform: number[]
  /** Serialized compact onset features for instant chart regeneration across modes/difficulties */
  framesPerSec: number
  lowFlux: number[]
  midFlux: number[]
  highFlux: number[]
  sustainEnergy: number[]
  centroid: number[]
}

export type PatternStyle = 'balanced' | 'melodic' | 'intense'

export interface SongItem {
  id: string
  title: string
  artist: string
  genre: string
  bpm: number
  beatOffset: number
  duration: number
  source: 'builtin' | 'custom' | 'youtube'
  /** Electron userData filename or IndexedDB key for custom audio */
  storedFileName?: string
  /** YouTube 11-char video ID when source === 'youtube' */
  youtubeId?: string
  /** Beat-grid pattern vibe for YouTube tracks */
  patternStyle?: PatternStyle
  coverUrl?: string
  accentHue: number
  waveform: number[]
  addedAt: number
  customOffsetMs?: number
  summaries: Record<string, ChartSummary>
}

export interface ScoreRecord {
  songId: string
  mode: KeyMode
  difficulty: Difficulty
  score: number
  accuracy: number
  maxCombo: number
  grade: Grade
  badge: ClearBadge
  judges: Record<JudgeType, number>
  playedAt: number
}

export interface PlayResult extends ScoreRecord {
  totalNotes: number
  feverMax: number
  /** Signed hit offsets in milliseconds (negative = FAST, positive = SLOW) */
  timingOffsetsMs: number[]
  meanOffsetMs: number
  isNewBest: boolean
}

export interface PlayerSettings {
  speed: number
  audioOffsetMs: number
  musicVolume: number
  hitsoundVolume: number
  hitsoundEnabled: boolean
  autoFever: boolean
  showFastSlow: boolean
  bgaDim: number
  keys4B: [string, string, string, string]
  keys6B: [string, string, string, string, string, string]
  feverKey: string
}

export interface PersistedStore {
  customSongs: SongItem[]
  records: Record<string, ScoreRecord>
  settings: PlayerSettings
}

export const DEFAULT_SETTINGS: PlayerSettings = {
  speed: 4.5,
  audioOffsetMs: 0,
  musicVolume: 0.8,
  hitsoundVolume: 0.45,
  hitsoundEnabled: true,
  autoFever: true,
  showFastSlow: true,
  bgaDim: 0.65,
  keys4B: ['KeyD', 'KeyF', 'KeyJ', 'KeyK'],
  keys6B: ['KeyS', 'KeyD', 'KeyF', 'KeyJ', 'KeyK', 'KeyL'],
  feverKey: 'Space',
}

export function chartKey(mode: KeyMode, difficulty: Difficulty): string {
  return `${mode}_${difficulty}`
}

export function recordKey(
  songId: string,
  mode: KeyMode,
  difficulty: Difficulty,
): string {
  return `${songId}__${mode}__${difficulty}`
}

export interface DesktopBridge {
  isDesktop: boolean
  pickAudioFiles: () => Promise<
    Array<{
      id: string
      originalName: string
      storedFileName: string
      size: number
    }>
  >
  saveDroppedAudio: (payload: { name: string; bytes: Uint8Array }) => Promise<{
    id: string
    originalName: string
    storedFileName: string
    size: number
  }>
  readAudio: (storedFileName: string) => Promise<Uint8Array>
  deleteAudio: (storedFileName: string) => Promise<boolean>
  loadStore: () => Promise<PersistedStore | null>
  saveStore: (data: PersistedStore) => Promise<boolean>
  toggleFullscreen: () => Promise<boolean>
}

declare global {
  interface Window {
    eternalDesktop?: DesktopBridge
  }
}
