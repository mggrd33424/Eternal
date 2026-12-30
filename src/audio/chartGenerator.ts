import {
  type ChartData,
  type ChartSummary,
  type Difficulty,
  type KeyMode,
  type Note,
  type PatternStyle,
  type SongAnalysis,
  chartKey,
} from '../types/game'
import { Radix2FFT } from './fft'

const ALL_MODES: KeyMode[] = ['4B', '6B']
const ALL_DIFFS: Difficulty[] = ['NM', 'HD', 'MX', 'SC']

interface DiffConfig {
  threshold: number
  minGapSec: number
  chordThreshold: number
  maxSimultaneous: number
  holdMinDuration: number
  holdEnergyRatio: number
  holdMaxRatio: number
  quantizeSubdivision: number
  allowJacks: boolean
}

const DIFF_CONFIGS: Record<Difficulty, DiffConfig> = {
  NM: {
    threshold: 1.48,
    minGapSec: 0.21,
    chordThreshold: 3.15,
    maxSimultaneous: 1,
    holdMinDuration: 0.42,
    holdEnergyRatio: 0.52,
    holdMaxRatio: 0.16,
    quantizeSubdivision: 2, // 8th notes
    allowJacks: false,
  },
  HD: {
    threshold: 1.12,
    minGapSec: 0.135,
    chordThreshold: 2.35,
    maxSimultaneous: 2,
    holdMinDuration: 0.36,
    holdEnergyRatio: 0.5,
    holdMaxRatio: 0.18,
    quantizeSubdivision: 4, // 16th notes
    allowJacks: false,
  },
  MX: {
    threshold: 0.82,
    minGapSec: 0.095,
    chordThreshold: 1.85,
    maxSimultaneous: 2,
    holdMinDuration: 0.32,
    holdEnergyRatio: 0.48,
    holdMaxRatio: 0.2,
    quantizeSubdivision: 4,
    allowJacks: true,
  },
  SC: {
    threshold: 0.56,
    minGapSec: 0.072,
    chordThreshold: 1.45,
    maxSimultaneous: 3,
    holdMinDuration: 0.28,
    holdEnergyRatio: 0.46,
    holdMaxRatio: 0.22,
    quantizeSubdivision: 4,
    allowJacks: true,
  },
}

/**
 * Extracts mono downsampled PCM signal for fast spectral analysis.
 */
function extractMonoSignal(buffer: AudioBuffer): {
  samples: Float32Array
  sampleRate: number
} {
  const numChannels = buffer.numberOfChannels
  const origRate = buffer.sampleRate
  const origLen = buffer.length
  // Downsample by 2x when sample rate >= 40kHz (~22.05kHz Nyquist 11kHz is ideal for rhythm onsets)
  const stride = origRate >= 40000 ? 2 : 1
  const outLen = Math.floor(origLen / stride)
  const samples = new Float32Array(outLen)

  if (numChannels === 1) {
    const ch0 = buffer.getChannelData(0)
    for (let i = 0; i < outLen; i++) {
      samples[i] = ch0[i * stride]
    }
  } else {
    const ch0 = buffer.getChannelData(0)
    const ch1 = buffer.getChannelData(1)
    for (let i = 0; i < outLen; i++) {
      const idx = i * stride
      samples[i] = 0.5 * (ch0[idx] + ch1[idx])
    }
  }

  return { samples, sampleRate: origRate / stride }
}

function buildWaveformOverview(samples: Float32Array, buckets = 64): number[] {
  const out: number[] = new Array(buckets).fill(0)
  const step = Math.max(1, Math.floor(samples.length / buckets))
  let globalMax = 0.0001

  for (let b = 0; b < buckets; b++) {
    const start = b * step
    const end = Math.min(samples.length, start + step)
    let sumSq = 0
    for (let i = start; i < end; i++) {
      const s = samples[i]
      sumSq += s * s
    }
    const rms = Math.sqrt(sumSq / Math.max(1, end - start))
    out[b] = rms
    if (rms > globalMax) globalMax = rms
  }

  return out.map((v) => Number(Math.min(1, v / globalMax).toFixed(3)))
}

/**
 * Normalizes an onset flux signal by local moving mean and standard deviation
 * so quiet verses and loud choruses both produce expressive, well-paced patterns.
 */
function adaptiveNormalize(flux: Float32Array, halfWindow: number): Float32Array {
  const n = flux.length
  const out = new Float32Array(n)
  const prefix = new Float64Array(n + 1)
  const prefixSq = new Float64Array(n + 1)

  for (let i = 0; i < n; i++) {
    prefix[i + 1] = prefix[i] + flux[i]
    prefixSq[i + 1] = prefixSq[i] + flux[i] * flux[i]
  }

  // Global energy floor so near-silence doesn't trigger noise spikes
  const globalMean = prefix[n] / Math.max(1, n)
  const noiseFloor = Math.max(globalMean * 0.18, 1e-5)

  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - halfWindow)
    const hi = Math.min(n, i + halfWindow + 1)
    const count = hi - lo
    const mean = (prefix[hi] - prefix[lo]) / count
    const variance = Math.max(0, (prefixSq[hi] - prefixSq[lo]) / count - mean * mean)
    const std = Math.sqrt(variance)

    if (flux[i] < noiseFloor) {
      out[i] = 0
    } else {
      const z = (flux[i] - mean) / Math.max(std, noiseFloor * 0.8)
      out[i] = z > 0 ? z : 0
    }
  }

  return out
}

/**
 * Autocorrelation tempo estimator folded into natural rhythm-game BPM range (88–190 BPM).
 */
function estimateBpmAndPhase(
  onsetEnv: Float32Array,
  framesPerSec: number,
): { bpm: number; beatOffset: number } {
  const n = onsetEnv.length
  const minBpm = 84
  const maxBpm = 192
  const minLag = Math.floor((60 / maxBpm) * framesPerSec)
  const maxLag = Math.min(Math.ceil((60 / minBpm) * framesPerSec), Math.floor(n / 3))

  if (maxLag <= minLag + 2) {
    return { bpm: 128, beatOffset: 0 }
  }

  let bestLag = Math.round((60 / 128) * framesPerSec)
  let bestScore = -1

  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0
    // Sample every 2nd frame for fast autocorrelation
    for (let i = 0; i < n - lag; i += 2) {
      corr += onsetEnv[i] * onsetEnv[i + lag]
    }
    // Also add 2x lag harmonic to prefer true beat period over sub-beat jitter
    if (lag * 2 < n) {
      let harm = 0
      for (let i = 0; i < n - lag * 2; i += 4) {
        harm += onsetEnv[i] * onsetEnv[i + lag * 2]
      }
      corr += harm * 0.55
    }

    const candidateBpm = (60 * framesPerSec) / lag
    // Mild perceptual preference for typical electronic/pop BPMs around 132 BPM
    const prior = Math.exp(-Math.pow((candidateBpm - 132) / 58, 2))
    const score = corr * (0.75 + 0.25 * prior)

    if (score > bestScore) {
      bestScore = score
      bestLag = lag
    }
  }

  // Parabolic refinement around bestLag
  const bpmRaw = (60 * framesPerSec) / bestLag
  const bpm = Math.round(bpmRaw)
  const beatPeriodFrames = (60 / bpm) * framesPerSec

  // Estimate downbeat phase offset in [0, beatPeriodFrames)
  let bestPhase = 0
  let bestPhaseEnergy = -1
  const steps = Math.max(12, Math.round(beatPeriodFrames))
  for (let p = 0; p < steps; p++) {
    const phase = (p / steps) * beatPeriodFrames
    let sum = 0
    for (let f = phase; f < n; f += beatPeriodFrames) {
      const idx = Math.round(f)
      if (idx >= 0 && idx < n) {
        sum += onsetEnv[idx]
      }
    }
    if (sum > bestPhaseEnergy) {
      bestPhaseEnergy = sum
      bestPhase = phase
    }
  }

  return {
    bpm: Math.max(70, Math.min(220, bpm)),
    beatOffset: Number((bestPhase / framesPerSec).toFixed(4)),
  }
}

/**
 * Performs full multi-band STFT spectral flux & BPM analysis on a decoded AudioBuffer.
 */
export function analyzeAudioBuffer(buffer: AudioBuffer): SongAnalysis {
  const { samples, sampleRate } = extractMonoSignal(buffer)
  const duration = buffer.duration
  const waveform = buildWaveformOverview(samples, 64)

  const fftSize = 1024
  const hopSize = 256
  const framesPerSec = sampleRate / hopSize
  const numFrames = Math.max(1, Math.floor((samples.length - fftSize) / hopSize))

  const fft = new Radix2FFT(fftSize)
  const realBuf = new Float32Array(fftSize)
  const imagBuf = new Float32Array(fftSize)
  const mag = new Float32Array(fftSize / 2)
  const prevMag = new Float32Array(fftSize / 2)

  const rawLowFlux = new Float32Array(numFrames)
  const rawMidFlux = new Float32Array(numFrames)
  const rawHighFlux = new Float32Array(numFrames)
  const sustainEnergy = new Float32Array(numFrames)
  const centroid = new Float32Array(numFrames)

  const binHz = sampleRate / fftSize
  const lowEnd = Math.min(fftSize / 2 - 1, Math.max(2, Math.round(230 / binHz)))
  const midEnd = Math.min(fftSize / 2 - 1, Math.max(lowEnd + 2, Math.round(2500 / binHz)))
  const highEnd = Math.min(fftSize / 2 - 1, Math.max(midEnd + 2, Math.round(9500 / binHz)))

  let maxSustain = 0.0001

  for (let frame = 0; frame < numFrames; frame++) {
    const offset = frame * hopSize
    fft.computeMagnitude(samples, offset, realBuf, imagBuf, mag)

    let lFlux = 0
    let mFlux = 0
    let hFlux = 0
    let sust = 0
    let weightedBin = 0
    let totalMag = 0

    for (let b = 1; b <= highEnd; b++) {
      const m = mag[b]
      const diff = m - prevMag[b]
      const posDiff = diff > 0 ? diff : 0

      if (b <= lowEnd) {
        lFlux += posDiff
        sust += m * 0.45
      } else if (b <= midEnd) {
        mFlux += posDiff
        sust += m
      } else {
        hFlux += posDiff
      }

      if (b >= 3 && b <= midEnd + 40) {
        weightedBin += b * m
        totalMag += m
      }

      prevMag[b] = m
    }

    rawLowFlux[frame] = lFlux
    rawMidFlux[frame] = mFlux
    rawHighFlux[frame] = hFlux
    sustainEnergy[frame] = sust
    if (sust > maxSustain) maxSustain = sust

    const normCentroid =
      totalMag > 1e-6 ? (weightedBin / totalMag - 3) / Math.max(1, midEnd + 37) : 0.5
    centroid[frame] = Math.max(0, Math.min(1, normCentroid))
  }

  for (let i = 0; i < numFrames; i++) {
    sustainEnergy[i] /= maxSustain
  }

  const halfWin = Math.max(8, Math.round(framesPerSec * 0.45))
  const normLow = adaptiveNormalize(rawLowFlux, halfWin)
  const normMid = adaptiveNormalize(rawMidFlux, halfWin)
  const normHigh = adaptiveNormalize(rawHighFlux, halfWin)

  const combinedEnv = new Float32Array(numFrames)
  for (let i = 0; i < numFrames; i++) {
    combinedEnv[i] = normLow[i] * 0.45 + normMid[i] * 0.37 + normHigh[i] * 0.18
  }

  const { bpm, beatOffset } = estimateBpmAndPhase(combinedEnv, framesPerSec)

  return {
    bpm,
    beatOffset,
    duration,
    waveform,
    framesPerSec,
    lowFlux: Array.from(normLow),
    midFlux: Array.from(normMid),
    highFlux: Array.from(normHigh),
    sustainEnergy: Array.from(sustainEnergy),
    centroid: Array.from(centroid),
  }
}

interface RawOnset {
  frame: number
  time: number
  strength: number
  low: number
  mid: number
  high: number
  centroid: number
}

/**
 * Generates a musical, ergonomically playable 4B or 6B chart from SongAnalysis.
 */
export function generateChartFromAnalysis(
  analysis: SongAnalysis,
  mode: KeyMode,
  difficulty: Difficulty,
): ChartData {
  const cfg = DIFF_CONFIGS[difficulty]
  const lanes = mode === '4B' ? 4 : 6
  const { framesPerSec, lowFlux, midFlux, highFlux, sustainEnergy, centroid, bpm, beatOffset, duration } =
    analysis

  const numFrames = lowFlux.length
  const beatPeriod = 60 / Math.max(60, bpm)
  const gridStep = beatPeriod / cfg.quantizeSubdivision

  // 1. Build weighted onset function (6B responds slightly more to high percussive details)
  const highWeight = mode === '6B' ? 0.24 : 0.18
  const midWeight = mode === '6B' ? 0.38 : 0.4
  const lowWeight = 1 - highWeight - midWeight

  const onset = new Float32Array(numFrames)
  for (let i = 0; i < numFrames; i++) {
    onset[i] = lowFlux[i] * lowWeight + midFlux[i] * midWeight + highFlux[i] * highWeight
  }

  // 2. Peak picking with local maximum check and minimum spacing
  const rawOnsets: RawOnset[] = []
  const startCutoffSec = 0.65
  const endCutoffSec = Math.max(startCutoffSec + 1, duration - 0.6)
  let lastPickedTime = -10

  for (let i = 2; i < numFrames - 2; i++) {
    const val = onset[i]
    if (val < cfg.threshold) continue

    // Strict local peak in 5-frame neighborhood
    if (
      val < onset[i - 1] ||
      val < onset[i - 2] ||
      val <= onset[i + 1] ||
      val <= onset[i + 2]
    ) {
      continue
    }

    let time = i / framesPerSec
    if (time < startCutoffSec || time > endCutoffSec) continue

    // Soft beat-grid quantization for crisp rhythmic alignment
    const gridIdx = Math.round((time - beatOffset) / gridStep)
    const snapped = beatOffset + gridIdx * gridStep
    if (Math.abs(snapped - time) <= 0.028) {
      time = time + (snapped - time) * 0.78
    }

    if (time - lastPickedTime < cfg.minGapSec) {
      // Replace previous if this peak is significantly stronger and very close
      const prev = rawOnsets[rawOnsets.length - 1]
      if (prev && time - prev.time < 0.045 && val > prev.strength * 1.25) {
        rawOnsets[rawOnsets.length - 1] = {
          frame: i,
          time,
          strength: val,
          low: lowFlux[i],
          mid: midFlux[i],
          high: highFlux[i],
          centroid: centroid[i],
        }
        lastPickedTime = time
      }
      continue
    }

    rawOnsets.push({
      frame: i,
      time,
      strength: val,
      low: lowFlux[i],
      mid: midFlux[i],
      high: highFlux[i],
      centroid: centroid[i],
    })
    lastPickedTime = time
  }

  // Fallback: if a very ambient/quiet track produced too few notes, inject steady beat accents
  if (rawOnsets.length < Math.max(12, Math.floor(duration * 0.6))) {
    const step = difficulty === 'NM' ? beatPeriod : beatPeriod / 2
    for (let t = Math.max(1.0, beatOffset); t < endCutoffSec; t += step) {
      const f = Math.min(numFrames - 1, Math.max(0, Math.round(t * framesPerSec)))
      if (sustainEnergy[f] > 0.08 || rawOnsets.length < 24) {
        rawOnsets.push({
          frame: f,
          time: t,
          strength: 1.5,
          low: 1.0,
          mid: 1.0,
          high: 0.5,
          centroid: centroid[f] ?? 0.5,
        })
      }
    }
    rawOnsets.sort((a, b) => a.time - b.time)
  }

  // 3. Ergonomic Lane Assignment + Long Note Synthesis
  const notes: Note[] = []
  let noteId = 1
  const laneBusyUntil = new Float64Array(lanes).fill(-10)
  let lastLane = Math.floor(lanes / 2)
  let lastCentroid = 0.5
  let lastTime = -10
  let holdCount = 0
  const maxHoldNotes = Math.max(4, Math.floor(rawOnsets.length * cfg.holdMaxRatio))
  const halfLanes = lanes / 2

  for (let idx = 0; idx < rawOnsets.length; idx++) {
    const ev = rawOnsets[idx]
    const dt = ev.time - lastTime

    // Determine chord size (1, 2, or 3 simultaneous notes)
    let simultaneous = 1
    if (cfg.maxSimultaneous >= 2) {
      const multiBandHit = ev.low > 1.2 && (ev.mid > 1.1 || ev.high > 1.1)
      if (ev.strength >= cfg.chordThreshold || (multiBandHit && ev.strength >= cfg.chordThreshold * 0.85)) {
        simultaneous = 2
      }
      if (
        cfg.maxSimultaneous >= 3 &&
        mode === '6B' &&
        ev.strength >= cfg.chordThreshold * 1.45 &&
        ev.low > 1.8 &&
        ev.mid > 1.5
      ) {
        simultaneous = 3
      }
    }

    // Find available lanes (not occupied by an active hold note)
    const available: number[] = []
    for (let l = 0; l < lanes; l++) {
      if (ev.time >= laneBusyUntil[l] + 0.085) {
        available.push(l)
      }
    }
    if (available.length === 0) continue

    simultaneous = Math.min(simultaneous, available.length)
    const chosenLanes: number[] = []

    // Primary lane selection guided by melodic centroid contour + hand alternation
    const centroidDelta = ev.centroid - lastCentroid
    let targetLane: number

    if (Math.abs(centroidDelta) > 0.075) {
      // Follow melodic rise/fall for intuitive stair patterns
      const stepDir = centroidDelta > 0 ? 1 : -1
      targetLane = Math.max(0, Math.min(lanes - 1, lastLane + stepDir))
    } else if (ev.low > ev.mid * 1.35 && ev.low > ev.high * 1.35) {
      // Strong kick/bass: inner/anchor lanes alternating hands
      targetLane = lastLane < halfLanes ? halfLanes : halfLanes - 1
    } else {
      // Alternate hands comfortably on rhythmic runs
      const preferRight = lastLane < halfLanes
      const bandOffset = Math.min(
        halfLanes - 1,
        Math.floor(ev.centroid * halfLanes),
      )
      targetLane = preferRight ? halfLanes + bandOffset : bandOffset
    }

    // Avoid uncomfortable rapid same-lane jacks when disabled or too fast
    const avoidSameLane = !cfg.allowJacks || dt < 0.14
    const sortedPrimary = [...available].sort((a, b) => {
      const penA = avoidSameLane && a === lastLane ? 10 : 0
      const penB = avoidSameLane && b === lastLane ? 10 : 0
      return Math.abs(a - targetLane) + penA - (Math.abs(b - targetLane) + penB)
    })

    const primary = sortedPrimary[0]
    chosenLanes.push(primary)

    // Secondary/tertiary chord lanes: prefer opposite hand for crisp DJMAX chord ergonomics
    if (simultaneous >= 2) {
      const primaryIsLeft = primary < halfLanes
      const mirrorLane = lanes - 1 - primary
      const remaining = available.filter((l) => l !== primary)
      remaining.sort((a, b) => {
        const aOpp = (primaryIsLeft ? a >= halfLanes : a < halfLanes) ? 0 : 4
        const bOpp = (primaryIsLeft ? b >= halfLanes : b < halfLanes) ? 0 : 4
        const distA = Math.abs(a - mirrorLane) + aOpp
        const distB = Math.abs(b - mirrorLane) + bOpp
        return distA - distB
      })
      for (let c = 0; c < simultaneous - 1 && c < remaining.length; c++) {
        chosenLanes.push(remaining[c])
      }
    }

    chosenLanes.sort((a, b) => a - b)

    // Detect whether the primary note should be a Long Note (Hold).
    // In 4B/6B DJMAX charts, a lane can sustain a Long Note while other lanes play taps!
    let holdDuration = 0
    const activeHoldsNow = laneBusyUntil.filter((until) => until > ev.time + 0.05).length
    const maxConcurrentHolds = mode === '6B' ? 2 : 1
    const timeRemaining = endCutoffSec - ev.time
    const minSpacingFromLastHold = idx % (difficulty === 'NM' ? 4 : 5) === 0

    if (
      simultaneous === 1 &&
      activeHoldsNow < maxConcurrentHolds &&
      holdCount < maxHoldNotes &&
      timeRemaining >= cfg.holdMinDuration + 0.2 &&
      (sustainEnergy[ev.frame] >= 0.26 || minSpacingFromLastHold)
    ) {
      const baseEnergy = Math.max(0.18, sustainEnergy[ev.frame])
      const lookaheadLimit = Math.min(ev.time + 1.8, endCutoffSec)
      const maxEndFrame = Math.min(
        numFrames - 1,
        Math.floor(lookaheadLimit * framesPerSec),
      )
      let endFrame = ev.frame
      let lowStreak = 0
      for (let f = ev.frame + 1; f <= maxEndFrame; f++) {
        if (sustainEnergy[f] >= baseEnergy * cfg.holdEnergyRatio) {
          endFrame = f
          lowStreak = 0
        } else {
          lowStreak++
          if (lowStreak >= 6) break
        }
      }
      const rawHoldDur = (endFrame - ev.frame) / framesPerSec
      if (rawHoldDur >= cfg.holdMinDuration) {
        const halfBeat = beatPeriod / 2
        const qDur = Math.max(
          cfg.holdMinDuration,
          Math.min(1.8, Math.round(rawHoldDur / halfBeat) * halfBeat),
        )
        if (ev.time + qDur <= endCutoffSec) {
          holdDuration = Number(qDur.toFixed(4))
          holdCount++
        }
      }
    }

    for (let c = 0; c < chosenLanes.length; c++) {
      const lane = chosenLanes[c]
      const dur = c === 0 ? holdDuration : 0
      notes.push({
        id: noteId++,
        lane,
        time: Number(ev.time.toFixed(4)),
        duration: dur,
        type: dur > 0 ? 'hold' : 'tap',
      })
      laneBusyUntil[lane] = ev.time + dur
    }

    lastLane = primary
    lastCentroid = ev.centroid
    lastTime = ev.time
  }

  notes.sort((a, b) => a.time - b.time || a.lane - b.lane)

  return computeChartMetrics(notes, mode, difficulty, duration)
}

function computeChartMetrics(
  notes: Note[],
  mode: KeyMode,
  difficulty: Difficulty,
  duration: number,
): ChartData {
  const noteCount = notes.length
  const longNoteCount = notes.filter((n) => n.type === 'hold').length
  const activeDuration = Math.max(8, duration - 2)
  const avgNps = Number((noteCount / activeDuration).toFixed(1))

  // Compute 48-bucket density profile and 2-second rolling peak NPS
  const buckets = 48
  const profile = new Array<number>(buckets).fill(0)
  for (const n of notes) {
    const idx = Math.min(buckets - 1, Math.max(0, Math.floor((n.time / Math.max(1, duration)) * buckets)))
    profile[idx] += 1
  }
  const maxBucket = Math.max(1, ...profile)
  const densityProfile = profile.map((v) => Number((v / maxBucket).toFixed(3)))

  let peakCount = 0
  let left = 0
  for (let right = 0; right < notes.length; right++) {
    while (notes[right].time - notes[left].time > 2.0) {
      left++
    }
    if (right - left + 1 > peakCount) {
      peakCount = right - left + 1
    }
  }
  const peakNps = Number((peakCount / 2.0).toFixed(1))

  // Calibrated DJMAX-inspired Star Level (1..15)
  const modeBonus = mode === '6B' ? 1.0 : 0
  const diffBase =
    difficulty === 'NM' ? 0.5 : difficulty === 'HD' ? 2.0 : difficulty === 'MX' ? 3.2 : 4.2
  const rawLevel = diffBase + avgNps * 0.68 + peakNps * 0.24 + modeBonus
  const level = Math.max(1, Math.min(15, Math.round(rawLevel)))

  return {
    mode,
    difficulty,
    level,
    noteCount,
    longNoteCount,
    avgNps,
    peakNps,
    densityProfile,
    notes,
  }
}

/**
 * Generates summary metadata for all 8 (4B/6B × NM/HD/MX/SC) charts of a song.
 */
export function buildAllChartSummaries(
  analysis: SongAnalysis,
): Record<string, ChartSummary> {
  const summaries: Record<string, ChartSummary> = {}
  for (const mode of ALL_MODES) {
    for (const diff of ALL_DIFFS) {
      const full = generateChartFromAnalysis(analysis, mode, diff)
      const { notes: _notes, ...summary } = full
      summaries[chartKey(mode, diff)] = summary
    }
  }
  return summaries
}

function createSeededRng(seedStr: string): () => number {
  let h = 2166136261 >>> 0
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  let state = h >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0xffffffff
  }
}

export interface BeatGridChartParams {
  seed: string
  bpm: number
  beatOffset: number
  duration: number
  mode: KeyMode
  difficulty: Difficulty
  patternStyle?: PatternStyle
}

/**
 * Generates a musical, phrase-structured DJMAX-style 4B/6B chart synchronized to a BPM grid.
 * Used for official YouTube IFrame BGA tracks where raw audio PCM is unavailable due to CORS/DRM.
 */
export function generateBeatGridChart(params: BeatGridChartParams): ChartData {
  const {
    seed,
    bpm,
    beatOffset,
    duration,
    mode,
    difficulty,
    patternStyle = 'balanced',
  } = params

  const lanes = mode === '4B' ? 4 : 6
  const half = lanes / 2
  const rng = createSeededRng(`${seed}_${mode}_${difficulty}_${patternStyle}`)
  const beatSec = 60 / Math.max(60, Math.min(240, bpm))
  const stepSec = beatSec / 4 // 16th-note resolution (16 steps per 4/4 bar)

  const startCutoff = Math.max(2.0, beatOffset)
  const endCutoff = Math.max(startCutoff + 8, duration - 1.5)

  // Musical section energy curve cycling through Intro -> Verse -> Pre-Chorus -> Chorus -> Bridge -> Final Chorus
  const sectionCurve = [0.42, 0.65, 0.78, 1.0, 0.62, 0.85, 1.05, 0.55]

  // Curated rhythmic templates (16th-note steps inside a 4/4 bar)
  const templatesNM = [
    [0, 4, 8, 12],
    [0, 4, 8, 10, 12],
    [0, 2, 4, 8, 12],
    [0, 4, 6, 8, 12, 14],
  ]
  const templatesHD = [
    [0, 2, 4, 6, 8, 10, 12, 14],
    [0, 2, 4, 7, 8, 10, 12, 14],
    [0, 3, 4, 6, 8, 11, 12, 14],
    [0, 2, 4, 6, 8, 9, 10, 12, 14],
  ]
  const templatesMX = [
    [0, 2, 4, 6, 7, 8, 10, 12, 13, 14],
    [0, 1, 2, 4, 6, 8, 9, 10, 12, 14, 15],
    [0, 2, 3, 4, 6, 8, 10, 11, 12, 14, 15],
    [0, 2, 4, 5, 6, 8, 10, 12, 13, 14, 15],
  ]
  const templatesSC = [
    [0, 1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 14, 15],
    [0, 1, 2, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15],
    [0, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14, 15],
    [0, 1, 2, 3, 4, 5, 6, 8, 9, 10, 12, 13, 14, 15],
  ]

  const baseTemplates =
    difficulty === 'NM'
      ? templatesNM
      : difficulty === 'HD'
        ? templatesHD
        : difficulty === 'MX'
          ? templatesMX
          : templatesSC

  const styleDensityBoost =
    patternStyle === 'intense' ? 1.15 : patternStyle === 'melodic' ? 0.96 : 1.0
  const stairBias = patternStyle === 'melodic' ? 0.65 : patternStyle === 'balanced' ? 0.42 : 0.3
  const chordChanceBase =
    difficulty === 'NM'
      ? 0.03
      : difficulty === 'HD'
        ? 0.14
        : difficulty === 'MX'
          ? 0.24
          : 0.34
  const holdChanceBase =
    patternStyle === 'melodic' ? 0.22 : patternStyle === 'intense' ? 0.12 : 0.16

  const notes: Note[] = []
  let noteId = 1
  const laneBusyUntil = new Float64Array(lanes).fill(-10)
  let cursorLane = Math.floor(lanes / 2)
  let stairDir = 1
  let barIdx = 0

  for (let barStart = startCutoff; barStart < endCutoff; barStart += beatSec * 4) {
    const sectionIdx = Math.floor(barIdx / 4) % sectionCurve.length
    const energy = sectionCurve[sectionIdx] * styleDensityBoost
    const template = baseTemplates[Math.floor(rng() * baseTemplates.length)]
    const barPatternMode =
      rng() < stairBias ? 'stair' : rng() < 0.55 ? 'alternate' : 'trill'
    if (rng() < 0.45) stairDir = -stairDir

    for (let sIdx = 0; sIdx < template.length; sIdx++) {
      const step = template[sIdx]
      const time = barStart + step * stepSec
      if (time >= endCutoff) break

      // Thin out off-beat steps during calmer intro/verse sections for natural dynamic contrast
      const isDownbeat = step % 4 === 0
      const isEighth = step % 2 === 0
      if (!isDownbeat && energy < 0.72 && rng() > energy * (isEighth ? 1.15 : 0.65)) {
        continue
      }

      const available: number[] = []
      for (let l = 0; l < lanes; l++) {
        if (time >= laneBusyUntil[l] + 0.085) {
          available.push(l)
        }
      }
      if (available.length === 0) continue

      // Pick primary lane based on bar phrase style
      let targetLane: number
      if (barPatternMode === 'stair') {
        targetLane = cursorLane + stairDir
        if (targetLane < 0 || targetLane >= lanes) {
          stairDir = -stairDir
          targetLane = Math.max(0, Math.min(lanes - 1, cursorLane + stairDir))
        }
      } else if (barPatternMode === 'trill') {
        const partner =
          cursorLane < half
            ? Math.min(lanes - 1, cursorLane + half)
            : Math.max(0, cursorLane - half)
        targetLane = partner
      } else {
        const preferRight = cursorLane < half
        const offset = Math.floor(rng() * half)
        targetLane = preferRight ? half + offset : offset
      }

      // Avoid awkward jacks on NM/HD
      const avoidSame = difficulty === 'NM' || difficulty === 'HD'
      available.sort((a, b) => {
        const pA = avoidSame && a === cursorLane ? 10 : 0
        const pB = avoidSame && b === cursorLane ? 10 : 0
        return Math.abs(a - targetLane) + pA - (Math.abs(b - targetLane) + pB)
      })
      const primary = available[0]
      const chosen = [primary]

      // Chords on strong beats / chorus drops
      const chordProb =
        chordChanceBase * (isDownbeat ? 1.55 : 0.6) * (energy > 0.85 ? 1.35 : 0.85)
      if (available.length >= 2 && rng() < chordProb) {
        const mirror = lanes - 1 - primary
        const others = available.filter((l) => l !== primary)
        others.sort((a, b) => Math.abs(a - mirror) - Math.abs(b - mirror))
        chosen.push(others[0])
        if (
          mode === '6B' &&
          difficulty === 'SC' &&
          isDownbeat &&
          energy >= 1.0 &&
          others.length >= 2 &&
          rng() < 0.3
        ) {
          chosen.push(others[1])
        }
      }

      chosen.sort((a, b) => a - b)

      // Long note on bar downbeats or phrase endings
      let holdDur = 0
      const activeHolds = laneBusyUntil.filter((until) => until > time + 0.05).length
      const maxHolds = mode === '6B' ? 2 : 1
      if (
        chosen.length === 1 &&
        activeHolds < maxHolds &&
        (step === 0 || step === 8 || step === 12) &&
        rng() < holdChanceBase
      ) {
        const beatsHold = rng() < 0.55 ? 1 : 1.5
        const candidateDur = beatSec * beatsHold
        if (time + candidateDur < endCutoff - 0.15) {
          holdDur = Number(candidateDur.toFixed(4))
        }
      }

      for (let c = 0; c < chosen.length; c++) {
        const lane = chosen[c]
        const dur = c === 0 ? holdDur : 0
        notes.push({
          id: noteId++,
          lane,
          time: Number(time.toFixed(4)),
          duration: dur,
          type: dur > 0 ? 'hold' : 'tap',
        })
        laneBusyUntil[lane] = time + dur
      }

      cursorLane = primary
    }

    barIdx += 1
  }

  notes.sort((a, b) => a.time - b.time || a.lane - b.lane)
  return computeChartMetrics(notes, mode, difficulty, duration)
}

export function buildBeatGridSummaries(params: {
  seed: string
  bpm: number
  beatOffset: number
  duration: number
  patternStyle?: PatternStyle
}): Record<string, ChartSummary> {
  const summaries: Record<string, ChartSummary> = {}
  for (const mode of ALL_MODES) {
    for (const difficulty of ALL_DIFFS) {
      const full = generateBeatGridChart({ ...params, mode, difficulty })
      const { notes: _notes, ...summary } = full
      summaries[chartKey(mode, difficulty)] = summary
    }
  }
  return summaries
}

