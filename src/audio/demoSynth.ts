/**
 * Procedural electronic music synthesizer for the 3 built-in ETERNAL showcase tracks.
 * Generates genuine multi-layered stereo PCM AudioBuffers (kick, snare, hats, bass, chords, lead)
 * so the player can immediately experience 4B/6B gameplay and our real DSP auto-charting.
 */

import starlightCover from '../assets/covers/starlight-horizon.jpg'
import neonCover from '../assets/covers/neon-overdrive.jpg'
import crimsonCover from '../assets/covers/crimson-velocity.jpg'

export interface BuiltinTrackSpec {
  id: string
  title: string
  artist: string
  genre: string
  bpm: number
  bars: number
  coverUrl: string
  accentHue: number
  style: 'house' | 'synthwave' | 'dnb'
}

export const BUILTIN_TRACK_SPECS: BuiltinTrackSpec[] = [
  {
    id: 'builtin-starlight-horizon',
    title: 'STARLIGHT HORIZON',
    artist: 'ETERNAL SOUND TEAM',
    genre: 'Melodic House',
    bpm: 128,
    bars: 30,
    coverUrl: starlightCover,
    accentHue: 192,
    style: 'house',
  },
  {
    id: 'builtin-neon-overdrive',
    title: 'NEON OVERDRIVE',
    artist: 'ETERNAL SOUND TEAM',
    genre: 'Cyber Synthwave',
    bpm: 148,
    bars: 34,
    coverUrl: neonCover,
    accentHue: 38,
    style: 'synthwave',
  },
  {
    id: 'builtin-crimson-velocity',
    title: 'CRIMSON VELOCITY',
    artist: 'ETERNAL SOUND TEAM',
    genre: 'Liquid DnB',
    bpm: 174,
    bars: 38,
    coverUrl: crimsonCover,
    accentHue: 350,
    style: 'dnb',
  },
]

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12)
}

function seededNoise(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return (s / 0xffffffff) * 2 - 1
  }
}

function addKick(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  startTime: number,
  amp = 0.65,
): void {
  const dur = 0.24
  const startIdx = Math.floor(startTime * sampleRate)
  const len = Math.floor(dur * sampleRate)
  for (let i = 0; i < len; i++) {
    const idx = startIdx + i
    if (idx < 0 || idx >= left.length) continue
    const t = i / sampleRate
    const phase = 2 * Math.PI * (46 * t + (135 / 36) * (1 - Math.exp(-t * 36)))
    const env = Math.exp(-t * 15) * (1 - Math.exp(-t * 500))
    const click = Math.exp(-t * 180) * 0.25
    const s = (Math.sin(phase) + click) * env * amp
    left[idx] += s
    right[idx] += s
  }
}

function addSnare(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  startTime: number,
  noise: () => number,
  amp = 0.42,
): void {
  const dur = 0.18
  const startIdx = Math.floor(startTime * sampleRate)
  const len = Math.floor(dur * sampleRate)
  let lp = 0
  for (let i = 0; i < len; i++) {
    const idx = startIdx + i
    if (idx < 0 || idx >= left.length) continue
    const t = i / sampleRate
    const tone = Math.sin(2 * Math.PI * (195 - 55 * t) * t) * Math.exp(-t * 28) * 0.6
    const n = noise()
    lp = lp * 0.3 + n * 0.7
    const snap = (n - lp * 0.4) * Math.exp(-t * 20) * 0.85
    const s = (tone + snap) * amp
    left[idx] += s * 0.96
    right[idx] += s * 1.04
  }
}

function addHat(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  startTime: number,
  noise: () => number,
  open = false,
  amp = 0.16,
): void {
  const dur = open ? 0.16 : 0.055
  const decay = open ? 18 : 65
  const startIdx = Math.floor(startTime * sampleRate)
  const len = Math.floor(dur * sampleRate)
  let prev = 0
  for (let i = 0; i < len; i++) {
    const idx = startIdx + i
    if (idx < 0 || idx >= left.length) continue
    const t = i / sampleRate
    const n = noise()
    const hp = n - prev * 0.85
    prev = n
    const s = hp * Math.exp(-t * decay) * amp
    left[idx] += s * 1.05
    right[idx] += s * 0.92
  }
}

function addSynthNote(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  startTime: number,
  duration: number,
  midi: number,
  options: {
    amp: number
    wave: 'saw' | 'pluck' | 'bass' | 'pad'
    pan?: number
  },
): void {
  const freq = midiToFreq(midi)
  const startIdx = Math.floor(startTime * sampleRate)
  const tail = options.wave === 'pad' ? 0.25 : 0.08
  const len = Math.floor((duration + tail) * sampleRate)
  const pan = options.pan ?? 0
  const lGain = Math.cos(((pan + 1) * Math.PI) / 4) * options.amp
  const rGain = Math.sin(((pan + 1) * Math.PI) / 4) * options.amp

  for (let i = 0; i < len; i++) {
    const idx = startIdx + i
    if (idx < 0 || idx >= left.length) continue
    const t = i / sampleRate

    let env: number
    if (options.wave === 'pluck') {
      const att = Math.min(1, t / 0.006)
      env = att * Math.exp(-t * (4.5 / Math.max(0.15, duration)))
    } else if (options.wave === 'bass') {
      const att = Math.min(1, t / 0.005)
      const rel = t > duration ? Math.exp(-(t - duration) * 28) : 1
      env = att * rel * (0.45 + 0.55 * Math.exp(-t * 8))
    } else if (options.wave === 'pad') {
      const att = Math.min(1, t / 0.08)
      const rel = t > duration ? Math.exp(-(t - duration) * 6) : 1
      env = att * rel
    } else {
      const att = Math.min(1, t / 0.008)
      const rel = t > duration ? Math.exp(-(t - duration) * 18) : 1
      env = att * rel * (0.72 + 0.28 * Math.exp(-t * 6))
    }

    let sample = 0
    if (options.wave === 'bass') {
      const sub = Math.sin(2 * Math.PI * freq * t)
      const saw = 2 * ((freq * t) % 1) - 1
      sample = sub * 0.65 + saw * 0.35
    } else if (options.wave === 'pad') {
      const s1 = Math.sin(2 * Math.PI * freq * t)
      const s2 = Math.sin(2 * Math.PI * freq * 1.003 * t + 0.4)
      const s3 = Math.sin(2 * Math.PI * freq * 2 * t) * 0.22
      sample = (s1 + s2 + s3) * 0.45
    } else {
      // Detuned dual supersaw + bright harmonic
      const p1 = (freq * t) % 1
      const p2 = (freq * 1.005 * t) % 1
      const p3 = (freq * 0.995 * t) % 1
      const saw = (2 * p1 - 1 + (2 * p2 - 1) * 0.7 + (2 * p3 - 1) * 0.7) / 2.4
      const sine = Math.sin(2 * Math.PI * freq * t)
      sample = options.wave === 'pluck' ? saw * 0.65 + sine * 0.35 : saw * 0.8 + sine * 0.2
    }

    left[idx] += sample * env * lGain
    right[idx] += sample * env * rGain
  }
}

export function synthesizeBuiltinTrack(
  ctx: BaseAudioContext,
  spec: BuiltinTrackSpec,
): AudioBuffer {
  const sampleRate = 44100
  const beatDur = 60 / spec.bpm
  const barDur = beatDur * 4
  const totalDur = spec.bars * barDur + 1.5
  const totalSamples = Math.floor(totalDur * sampleRate)

  const buffer = ctx.createBuffer(2, totalSamples, sampleRate)
  const left = buffer.getChannelData(0)
  const right = buffer.getChannelData(1)
  const noise = seededNoise(spec.bpm * 7919 + spec.bars * 31)

  const leadOffset = 1.0 // clean 1s lead-in

  if (spec.style === 'house') {
    // F minor / Ab major euphoric progression
    const chords = [
      [53, 56, 60, 63], // Fm7
      [49, 53, 56, 60], // Dbmaj7
      [51, 55, 58, 63], // Eb6
      [48, 51, 55, 58], // Cm7
    ]
    const melody = [
      [72, 0.5], [75, 0.5], [77, 1.0], [75, 0.5], [72, 0.5], [70, 1.0],
      [68, 0.5], [72, 0.5], [75, 1.0], [79, 0.5], [77, 0.5], [75, 1.0],
      [70, 0.5], [72, 0.5], [75, 0.5], [77, 0.5], [79, 1.0], [75, 1.0],
      [72, 0.5], [70, 0.5], [68, 0.5], [70, 0.5], [72, 1.5], [0, 0.5],
    ]

    for (let bar = 0; bar < spec.bars; bar++) {
      const barStart = leadOffset + bar * barDur
      const chord = chords[bar % chords.length]
      const isIntro = bar < 4
      const isBreak = bar >= 12 && bar < 16
      const isDrop = bar >= 16 && bar < 28
      const isOutro = bar >= 28

      // Pad sustain on downbeat
      if (!isOutro) {
        for (const n of chord) {
          addSynthNote(left, right, sampleRate, barStart, barDur * 0.92, n, {
            amp: isBreak ? 0.14 : 0.08,
            wave: 'pad',
            pan: (n % 2 === 0 ? -0.35 : 0.35),
          })
        }
      }

      // 4-on-the-floor kick & off-beat hats
      for (let b = 0; b < 4; b++) {
        const t = barStart + b * beatDur
        if (!isBreak) {
          addKick(left, right, sampleRate, t, isDrop ? 0.68 : 0.55)
        }
        if ((b === 1 || b === 3) && !isIntro && !isBreak) {
          addSnare(left, right, sampleRate, t, noise, isDrop ? 0.42 : 0.3)
        }
        addHat(left, right, sampleRate, t + beatDur * 0.5, noise, isDrop, 0.15)
        if (isDrop) {
          addHat(left, right, sampleRate, t + beatDur * 0.25, noise, false, 0.09)
          addHat(left, right, sampleRate, t + beatDur * 0.75, noise, false, 0.1)
        }
      }

      // Pumping 8th bassline
      if (!isIntro && !isOutro) {
        const bassRoot = chord[0] - 12
        for (let step = 0; step < 8; step++) {
          if (isBreak && step % 2 === 1) continue
          const t = barStart + step * (beatDur * 0.5)
          const note = step === 6 ? bassRoot + 7 : bassRoot
          addSynthNote(left, right, sampleRate, t, beatDur * 0.38, note, {
            amp: isDrop ? 0.34 : 0.25,
            wave: 'bass',
          })
        }
      }

      // Pluck arpeggios & main lead
      if (!isOutro) {
        const phraseBar = bar % 4
        const sliceStart = phraseBar * 6
        let cursor = 0
        for (let k = 0; k < 6 && sliceStart + k < melody.length; k++) {
          const [midi, beats] = melody[sliceStart + k]
          if (midi > 0) {
            addSynthNote(
              left,
              right,
              sampleRate,
              barStart + cursor * beatDur,
              beats * beatDur * 0.85,
              midi,
              {
                amp: isDrop ? 0.26 : 0.18,
                wave: isDrop ? 'saw' : 'pluck',
                pan: (k % 2 === 0 ? -0.22 : 0.22),
              },
            )
          }
          cursor += beats
        }
      }
    }
  } else if (spec.style === 'synthwave') {
    // D minor driving cyberpunk synthwave
    const roots = [38, 34, 36, 33] // D2, Bb1, C2, A1
    const arpPatterns = [
      [62, 65, 69, 74, 69, 65, 62, 69],
      [58, 62, 65, 70, 65, 62, 58, 65],
      [60, 64, 67, 72, 67, 64, 60, 67],
      [57, 61, 64, 69, 72, 69, 64, 61],
    ]
    const leadLine = [
      74, 0, 77, 76, 74, 0, 72, 74,
      70, 0, 74, 72, 70, 0, 69, 70,
      72, 0, 76, 74, 72, 74, 76, 79,
      81, 0, 79, 77, 76, 0, 74, 0,
    ]

    for (let bar = 0; bar < spec.bars; bar++) {
      const barStart = leadOffset + bar * barDur
      const root = roots[bar % 4]
      const arp = arpPatterns[bar % 4]
      const isBuild = bar < 4 || (bar >= 16 && bar < 20)
      const isChorus = (bar >= 8 && bar < 16) || (bar >= 20 && bar < 32)

      // Driving 8th bass
      for (let s = 0; s < 8; s++) {
        const t = barStart + s * (beatDur * 0.5)
        addSynthNote(
          left,
          right,
          sampleRate,
          t,
          beatDur * 0.42,
          s % 2 === 0 ? root : root + 12,
          { amp: 0.34, wave: 'bass' },
        )
      }

      // Punchy synthwave drums
      for (let b = 0; b < 4; b++) {
        const t = barStart + b * beatDur
        if (b === 0 || b === 2 || (isChorus && b === 3)) {
          addKick(left, right, sampleRate, t, 0.66)
        }
        if ((b === 1 || b === 3) && !isBuild) {
          addSnare(left, right, sampleRate, t, noise, 0.48)
        }
        addHat(left, right, sampleRate, t, noise, false, 0.11)
        addHat(left, right, sampleRate, t + beatDur * 0.5, noise, b === 3, 0.15)
      }

      // 8th-note cyber arpeggio
      for (let s = 0; s < 8; s++) {
        const t = barStart + s * (beatDur * 0.5)
        addSynthNote(left, right, sampleRate, t, beatDur * 0.35, arp[s], {
          amp: isChorus ? 0.18 : 0.21,
          wave: 'pluck',
          pan: s % 2 === 0 ? -0.32 : 0.32,
        })
      }

      // Soaring saw lead during main sections
      if (isChorus || (bar >= 4 && bar < 8)) {
        const offset = (bar % 4) * 8
        for (let s = 0; s < 8; s++) {
          const midi = leadLine[offset + s]
          if (midi > 0) {
            const sustain = leadLine[offset + s + 1] === 0 ? beatDur * 0.95 : beatDur * 0.44
            addSynthNote(left, right, sampleRate, barStart + s * (beatDur * 0.5), sustain, midi, {
              amp: 0.25,
              wave: 'saw',
              pan: 0.08,
            })
          }
        }
      }
    }
  } else {
    // High-energy 174 BPM Liquid Drum & Bass (E minor)
    const chords = [
      [52, 55, 59, 62], // Em7
      [48, 52, 55, 59], // Cmaj7
      [50, 54, 57, 62], // D6
      [47, 50, 54, 59], // Bm7
    ]
    const riffs = [
      [76, 79, 83, 81, 79, 76, 74, 76],
      [72, 76, 79, 83, 79, 76, 74, 72],
      [74, 78, 81, 86, 83, 81, 78, 74],
      [71, 74, 78, 83, 81, 78, 76, 74],
    ]

    for (let bar = 0; bar < spec.bars; bar++) {
      const barStart = leadOffset + bar * barDur
      const chord = chords[bar % 4]
      const riff = riffs[bar % 4]
      const isIntro = bar < 4
      const isDrop = (bar >= 8 && bar < 20) || (bar >= 24 && bar < 36)
      const isBreak = bar >= 20 && bar < 24

      // Atmospheric pad
      for (const n of chord) {
        addSynthNote(left, right, sampleRate, barStart, barDur * 0.95, n, {
          amp: isBreak ? 0.14 : 0.075,
          wave: 'pad',
          pan: n % 2 === 0 ? -0.4 : 0.4,
        })
      }

      // Signature DnB 2-step breakbeat (Kick on 0, 2.5; Snare on 1, 3)
      if (!isBreak) {
        addKick(left, right, sampleRate, barStart, 0.7)
        addKick(left, right, sampleRate, barStart + beatDur * 2.5, 0.65)
        if (!isIntro) {
          addSnare(left, right, sampleRate, barStart + beatDur * 1.0, noise, 0.5)
          addSnare(left, right, sampleRate, barStart + beatDur * 3.0, noise, 0.52)
          if (isDrop && bar % 2 === 1) {
            // Ghost snare accents
            addSnare(left, right, sampleRate, barStart + beatDur * 1.75, noise, 0.24)
            addSnare(left, right, sampleRate, barStart + beatDur * 3.5, noise, 0.28)
          }
        }
        // Crisp 8th & 16th DnB hi-hat ride
        for (let s = 0; s < 8; s++) {
          addHat(
            left,
            right,
            sampleRate,
            barStart + s * (beatDur * 0.5),
            noise,
            s === 2 || s === 6,
            isDrop ? 0.16 : 0.11,
          )
        }
      }

      // Rolling Reese bass
      const bassNote = chord[0] - 12
      addSynthNote(left, right, sampleRate, barStart, beatDur * 2.4, bassNote, {
        amp: isDrop ? 0.36 : 0.22,
        wave: 'bass',
      })
      addSynthNote(
        left,
        right,
        sampleRate,
        barStart + beatDur * 2.5,
        beatDur * 1.4,
        bassNote + (bar % 2 === 0 ? 5 : 7),
        { amp: isDrop ? 0.34 : 0.2, wave: 'bass' },
      )

      // Fast kinetic lead riff on drops
      if (isDrop || (bar >= 4 && bar < 8)) {
        for (let s = 0; s < 8; s++) {
          const t = barStart + s * (beatDur * 0.5)
          addSynthNote(left, right, sampleRate, t, beatDur * 0.4, riff[s], {
            amp: isDrop ? 0.22 : 0.16,
            wave: isDrop ? 'saw' : 'pluck',
            pan: s % 2 === 0 ? -0.25 : 0.25,
          })
        }
      }
    }
  }

  // Soft-clip master limiter to prevent any clipping distortion
  for (let i = 0; i < totalSamples; i++) {
    left[i] = Math.tanh(left[i] * 0.92)
    right[i] = Math.tanh(right[i] * 0.92)
  }

  return buffer
}
