import { BUILTIN_TRACK_SPECS, synthesizeBuiltinTrack } from './demoSynth'
import { analyzeAudioBuffer } from './chartGenerator'
import type { SongAnalysis } from '../types/game'

/**
 * Centralized Web Audio API engine managing audio decoding, low-latency hitsounds,
 * song preview playback, and high-precision playback clocks + real-time analyser.
 */
class AudioEngineManager {
  private ctx: AudioContext | null = null
  private bufferCache = new Map<string, AudioBuffer>()
  private analysisCache = new Map<string, SongAnalysis>()
  private previewSource: AudioBufferSourceNode | null = null
  private previewGain: GainNode | null = null
  private previewSongId: string | null = null

  getContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      this.ctx = new AudioCtx({ latencyHint: 'interactive' })
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume()
    }
    return this.ctx
  }

  async decodeArrayBuffer(data: ArrayBuffer): Promise<AudioBuffer> {
    const ctx = this.getContext()
    // Clone because decodeAudioData detaches the passed ArrayBuffer
    const copy = data.slice(0)
    return ctx.decodeAudioData(copy)
  }

  getCachedBuffer(songId: string): AudioBuffer | undefined {
    return this.bufferCache.get(songId)
  }

  setCachedBuffer(songId: string, buffer: AudioBuffer): void {
    this.bufferCache.set(songId, buffer)
  }

  getCachedAnalysis(songId: string): SongAnalysis | undefined {
    return this.analysisCache.get(songId)
  }

  setCachedAnalysis(songId: string, analysis: SongAnalysis): void {
    this.analysisCache.set(songId, analysis)
  }

  ensureBuiltinBuffer(songId: string): AudioBuffer | null {
    const existing = this.bufferCache.get(songId)
    if (existing) return existing

    const spec = BUILTIN_TRACK_SPECS.find((s) => s.id === songId)
    if (!spec) return null

    const ctx = this.getContext()
    const buf = synthesizeBuiltinTrack(ctx, spec)
    this.bufferCache.set(songId, buf)
    return buf
  }

  ensureAnalysis(songId: string, buffer: AudioBuffer): SongAnalysis {
    const existing = this.analysisCache.get(songId)
    if (existing) return existing
    const analysis = analyzeAudioBuffer(buffer)
    this.analysisCache.set(songId, analysis)
    return analysis
  }

  /**
   * Plays a crisp, ultra-low-latency synthesized arcade key hitsound.
   */
  playHitsound(volume: number, isAccent = false): void {
    if (volume <= 0.005) return
    const ctx = this.getContext()
    const now = ctx.currentTime

    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'triangle'
    osc.frequency.setValueAtTime(isAccent ? 1280 : 980, now)
    osc.frequency.exponentialRampToValueAtTime(isAccent ? 420 : 280, now + 0.038)

    gain.gain.setValueAtTime(volume * 0.24, now)
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.042)

    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(now)
    osc.stop(now + 0.045)
  }

  /**
   * Plays a clean metronome click for the Sync Calibration tool.
   */
  playMetronomeClick(accent = false, volume = 0.65): void {
    const ctx = this.getContext()
    const now = ctx.currentTime

    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(accent ? 1560 : 1040, now)
    osc.frequency.exponentialRampToValueAtTime(accent ? 880 : 620, now + 0.055)

    gain.gain.setValueAtTime(volume * 0.35, now)
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06)

    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(now)
    osc.stop(now + 0.065)
  }

  /**
   * Plays a looping highlight preview snippet on Song Select.
   */
  startPreview(songId: string, buffer: AudioBuffer, volume: number): void {
    if (this.previewSongId === songId && this.previewSource) {
      if (this.previewGain) {
        this.previewGain.gain.setTargetAtTime(volume * 0.45, this.getContext().currentTime, 0.05)
      }
      return
    }
    this.stopPreview()

    const ctx = this.getContext()
    if (ctx.state === 'suspended') {
      return
    }

    const src = ctx.createBufferSource()
    src.buffer = buffer
    src.loop = true
    const startAt = Math.min(Math.max(0, buffer.duration * 0.25), Math.max(0, buffer.duration - 16))
    src.loopStart = startAt
    src.loopEnd = Math.min(buffer.duration, startAt + 24)

    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.001, ctx.currentTime)
    gain.gain.linearRampToValueAtTime(volume * 0.42, ctx.currentTime + 0.35)

    src.connect(gain)
    gain.connect(ctx.destination)
    src.start(ctx.currentTime, startAt)

    this.previewSource = src
    this.previewGain = gain
    this.previewSongId = songId
  }

  stopPreview(): void {
    if (this.previewSource) {
      try {
        this.previewSource.stop()
        this.previewSource.disconnect()
      } catch {
        // already stopped
      }
    }
    if (this.previewGain) {
      try {
        this.previewGain.disconnect()
      } catch {
        // already disconnected
      }
    }
    this.previewSource = null
    this.previewGain = null
    this.previewSongId = null
  }
}

export const audioManager = new AudioEngineManager()
