import React, { useEffect, useRef, useState, useCallback } from 'react'
import { Pause, Play, RotateCcw, LogOut, Zap } from 'lucide-react'
import type {
  ChartData,
  JudgeType,
  Note,
  PlayerSettings,
  PlayResult,
  SongItem,
} from '../types/game'
import { audioManager } from '../audio/audioManager'
import {
  calculateGrade,
  DIFFICULTY_META,
  formatKeyCode,
  getLaneThemes,
  JUDGE_COLOR,
  JUDGE_LABEL,
  JUDGE_SCORE,
  JUDGE_WEIGHT,
  JUDGE_WINDOWS_MS,
} from './constants'

interface RuntimeNote extends Note {
  state: 'pending' | 'holding' | 'hit' | 'missed'
  lastHoldTick: number
}

interface HitSpark {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  maxLife: number
  color: string
  size: number
}

interface TimingTick {
  offsetMs: number
  createdAt: number
  color: string
}

interface LiveHudState {
  score: number
  combo: number
  maxCombo: number
  accuracy: number
  feverLevel: number
  feverGauge: number
  feverTimerRatio: number
  progress: number
  speed: number
  speedToast: string | null
  judges: Record<JudgeType, number>
}

interface RhythmCanvasProps {
  song: SongItem
  chart: ChartData
  audioBuffer: AudioBuffer
  settings: PlayerSettings
  autoPlay: boolean
  onSpeedChange: (newSpeed: number) => void
  onFinish: (result: PlayResult) => void
  onExit: () => void
}

const LEAD_IN_SEC = 2.0
const FEVER_DURATION_SEC = 10.5

export const RhythmCanvas: React.FC<RhythmCanvasProps> = ({
  song,
  chart,
  audioBuffer,
  settings,
  autoPlay,
  onSpeedChange,
  onFinish,
  onExit,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [paused, setPaused] = useState(false)
  const pausedRef = useRef(false)

  const [hud, setHud] = useState<LiveHudState>({
    score: 0,
    combo: 0,
    maxCombo: 0,
    accuracy: 100,
    feverLevel: 1,
    feverGauge: 0,
    feverTimerRatio: 0,
    progress: 0,
    speed: settings.speed,
    speedToast: null,
    judges: { MAX100: 0, MAX90: 0, MAX70: 0, MAX40: 0, BREAK: 0 },
  })

  // Mutable engine refs for zero-GC 60/120fps gameplay loop
  const speedRef = useRef(settings.speed)
  const settingsRef = useRef(settings)
  settingsRef.current = settings

  const sourceRef = useRef<AudioBufferSourceNode | null>(null)
  const gainRef = useRef<GainNode | null>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const freqDataRef = useRef<Uint8Array<ArrayBuffer> | null>(null)

  const audioStartCtxTimeRef = useRef(0)
  const pausedSongTimeRef = useRef(0)
  const finishedRef = useRef(false)
  const rafRef = useRef(0)
  const restartTokenRef = useRef(0)

  const lanesCount = chart.mode === '4B' ? 4 : 6
  const laneKeys = chart.mode === '4B' ? settings.keys4B : settings.keys6B
  const laneThemes = getLaneThemes(chart.mode)

  const runtimeNotesRef = useRef<RuntimeNote[]>([])
  const keyDownRef = useRef<boolean[]>(new Array(lanesCount).fill(false))
  const laneFlashRef = useRef<number[]>(new Array(lanesCount).fill(0))
  const sparksRef = useRef<HitSpark[]>([])
  const timingTicksRef = useRef<TimingTick[]>([])
  const timingOffsetsRef = useRef<number[]>([])

  const statsRef = useRef({
    score: 0,
    combo: 0,
    maxCombo: 0,
    weightedSum: 0,
    judgedCount: 0,
    feverLevel: 1,
    feverMax: 1,
    feverGauge: 0,
    feverTimer: 0,
    judges: { MAX100: 0, MAX90: 0, MAX70: 0, MAX40: 0, BREAK: 0 } as Record<JudgeType, number>,
    lastJudge: null as JudgeType | null,
    lastJudgeTime: 0,
    lastFastSlow: null as 'FAST' | 'SLOW' | null,
    comboPopTime: 0,
    speedToast: null as string | null,
    speedToastUntil: 0,
  })

  const totalOffsetSec = (settings.audioOffsetMs + (song.customOffsetMs ?? 0)) / 1000

  const stopAudioSource = useCallback(() => {
    if (sourceRef.current) {
      try {
        sourceRef.current.stop()
        sourceRef.current.disconnect()
      } catch {
        // already stopped
      }
      sourceRef.current = null
    }
  }, [])

  const getCurrentSongTime = useCallback((): number => {
    if (pausedRef.current) return pausedSongTimeRef.current
    const ctx = audioManager.getContext()
    return ctx.currentTime - audioStartCtxTimeRef.current - totalOffsetSec
  }, [totalOffsetSec])

  const startAudioFrom = useCallback(
    (fromSongTime: number, delaySec: number) => {
      stopAudioSource()
      const ctx = audioManager.getContext()
      const src = ctx.createBufferSource()
      src.buffer = audioBuffer

      const gain = ctx.createGain()
      gain.gain.value = settingsRef.current.musicVolume

      const analyser = ctx.createAnalyser()
      analyser.fftSize = 128
      analyser.smoothingTimeConstant = 0.78

      src.connect(gain)
      gain.connect(analyser)
      analyser.connect(ctx.destination)

      const now = ctx.currentTime
      if (fromSongTime <= 0) {
        const wait = Math.max(0.05, delaySec - fromSongTime)
        src.start(now + wait, 0)
        audioStartCtxTimeRef.current = now + wait
      } else {
        const wait = Math.max(0.05, delaySec)
        src.start(now + wait, fromSongTime)
        audioStartCtxTimeRef.current = now + wait - fromSongTime
      }

      sourceRef.current = src
      gainRef.current = gain
      analyserRef.current = analyser
      freqDataRef.current = new Uint8Array(analyser.frequencyBinCount)
    },
    [audioBuffer, stopAudioSource],
  )

  const initSession = useCallback(() => {
    restartTokenRef.current += 1
    finishedRef.current = false
    pausedRef.current = false
    setPaused(false)

    runtimeNotesRef.current = chart.notes.map((n) => ({
      ...n,
      state: 'pending',
      lastHoldTick: n.time,
    }))
    keyDownRef.current = new Array(lanesCount).fill(false)
    laneFlashRef.current = new Array(lanesCount).fill(0)
    sparksRef.current = []
    timingTicksRef.current = []
    timingOffsetsRef.current = []

    statsRef.current = {
      score: 0,
      combo: 0,
      maxCombo: 0,
      weightedSum: 0,
      judgedCount: 0,
      feverLevel: 1,
      feverMax: 1,
      feverGauge: 0,
      feverTimer: 0,
      judges: { MAX100: 0, MAX90: 0, MAX70: 0, MAX40: 0, BREAK: 0 },
      lastJudge: null,
      lastJudgeTime: 0,
      lastFastSlow: null,
      comboPopTime: 0,
      speedToast: null,
      speedToastUntil: 0,
    }

    audioManager.stopPreview()
    startAudioFrom(0, LEAD_IN_SEC)
  }, [chart.notes, lanesCount, startAudioFrom])

  const spawnSparks = useCallback(
    (lane: number, color: string, count = 12) => {
      const canvas = canvasRef.current
      if (!canvas) return
      const rect = canvas.getBoundingClientRect()
      const laneW = Math.min(92, Math.max(60, (rect.width * 0.42) / lanesCount))
      const highwayW = laneW * lanesCount
      const leftX = (rect.width - highwayW) / 2
      const cx = leftX + lane * laneW + laneW / 2
      const judgeY = rect.height * 0.84

      for (let i = 0; i < count; i++) {
        const angle = -Math.PI + Math.random() * Math.PI
        const speed = 110 + Math.random() * 290
        sparksRef.current.push({
          x: cx + (Math.random() - 0.5) * laneW * 0.65,
          y: judgeY,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 40,
          life: 0,
          maxLife: 0.24 + Math.random() * 0.2,
          color,
          size: 2.2 + Math.random() * 3.2,
        })
      }
    },
    [lanesCount],
  )

  const activateFeverIfReady = useCallback(() => {
    const st = statsRef.current
    if (st.feverGauge >= 100 && st.feverLevel < 5) {
      st.feverLevel += 1
      if (st.feverLevel > st.feverMax) st.feverMax = st.feverLevel
      st.feverGauge = 0
      st.feverTimer = FEVER_DURATION_SEC
    }
  }, [])

  const applyJudgement = useCallback(
    (judge: JudgeType, lane: number, diffMs?: number) => {
      const st = statsRef.current
      const nowPerf = performance.now()
      st.judges[judge] += 1
      st.judgedCount += 1
      st.weightedSum += JUDGE_WEIGHT[judge]
      st.lastJudge = judge
      st.lastJudgeTime = nowPerf

      if (diffMs !== undefined && judge !== 'BREAK') {
        timingOffsetsRef.current.push(diffMs)
        timingTicksRef.current.push({
          offsetMs: diffMs,
          createdAt: nowPerf,
          color: JUDGE_COLOR[judge],
        })
        if (timingTicksRef.current.length > 36) {
          timingTicksRef.current.shift()
        }
        if (Math.abs(diffMs) > 18) {
          st.lastFastSlow = diffMs < 0 ? 'FAST' : 'SLOW'
        } else {
          st.lastFastSlow = null
        }
      } else {
        st.lastFastSlow = null
      }

      if (judge === 'BREAK') {
        st.combo = 0
        st.feverLevel = 1
        st.feverGauge = Math.max(0, st.feverGauge - 35)
        st.feverTimer = 0
      } else {
        st.combo += 1
        if (st.combo > st.maxCombo) st.maxCombo = st.combo
        st.comboPopTime = nowPerf
        const feverMult = st.feverLevel
        st.score += Math.round(JUDGE_SCORE[judge] * feverMult)

        const gaugeAdd =
          judge === 'MAX100' ? 4.2 : judge === 'MAX90' ? 3.0 : judge === 'MAX70' ? 1.4 : 0.4
        st.feverGauge = Math.min(100, st.feverGauge + gaugeAdd)
        if (settingsRef.current.autoFever && st.feverGauge >= 100 && st.feverLevel < 5) {
          activateFeverIfReady()
        }

        laneFlashRef.current[lane] = 1
        spawnSparks(lane, JUDGE_COLOR[judge], judge === 'MAX100' ? 14 : 9)
      }
    },
    [activateFeverIfReady, spawnSparks],
  )

  const handleLanePress = useCallback(
    (lane: number) => {
      if (pausedRef.current || finishedRef.current || autoPlay) return
      keyDownRef.current[lane] = true
      laneFlashRef.current[lane] = Math.max(laneFlashRef.current[lane], 0.55)

      if (settingsRef.current.hitsoundEnabled) {
        audioManager.playHitsound(settingsRef.current.hitsoundVolume)
      }

      const songTime = getCurrentSongTime()
      const notes = runtimeNotesRef.current

      let target: RuntimeNote | null = null
      let bestAbsMs = Infinity
      let signedDiffMs = 0

      for (let i = 0; i < notes.length; i++) {
        const n = notes[i]
        if (n.lane !== lane || n.state !== 'pending') continue
        const diffMs = (songTime - n.time) * 1000
        if (diffMs < -JUDGE_WINDOWS_MS.MISS) break
        const absMs = Math.abs(diffMs)
        if (absMs <= JUDGE_WINDOWS_MS.MAX40 && absMs < bestAbsMs) {
          bestAbsMs = absMs
          signedDiffMs = diffMs
          target = n
        }
      }

      if (!target) return

      let judge: JudgeType = 'MAX40'
      if (bestAbsMs <= JUDGE_WINDOWS_MS.MAX100) judge = 'MAX100'
      else if (bestAbsMs <= JUDGE_WINDOWS_MS.MAX90) judge = 'MAX90'
      else if (bestAbsMs <= JUDGE_WINDOWS_MS.MAX70) judge = 'MAX70'

      if (target.type === 'hold') {
        target.state = 'holding'
        target.lastHoldTick = Math.max(target.time, songTime)
      } else {
        target.state = 'hit'
      }

      applyJudgement(judge, lane, signedDiffMs)
    },
    [applyJudgement, autoPlay, getCurrentSongTime],
  )

  const handleLaneRelease = useCallback(
    (lane: number) => {
      keyDownRef.current[lane] = false
      if (pausedRef.current || finishedRef.current || autoPlay) return

      const songTime = getCurrentSongTime()
      const notes = runtimeNotesRef.current
      for (let i = 0; i < notes.length; i++) {
        const n = notes[i]
        if (n.lane === lane && n.state === 'holding') {
          const endTime = n.time + n.duration
          const remainingMs = (endTime - songTime) * 1000
          if (remainingMs <= 135) {
            n.state = 'hit'
            spawnSparks(lane, laneThemes[lane].fillTop, 8)
          } else {
            n.state = 'missed'
            applyJudgement('BREAK', lane)
          }
          break
        }
      }
    },
    [applyJudgement, autoPlay, getCurrentSongTime, laneThemes, spawnSparks],
  )

  const adjustSpeed = useCallback(
    (delta: number) => {
      const next = Number(Math.max(1.0, Math.min(9.0, speedRef.current + delta)).toFixed(1))
      speedRef.current = next
      statsRef.current.speedToast = `SPEED ${next.toFixed(1)}x`
      statsRef.current.speedToastUntil = performance.now() + 1100
      onSpeedChange(next)
    },
    [onSpeedChange],
  )

  const togglePause = useCallback(() => {
    if (finishedRef.current) return
    if (!pausedRef.current) {
      pausedSongTimeRef.current = getCurrentSongTime()
      pausedRef.current = true
      setPaused(true)
      stopAudioSource()
    } else {
      pausedRef.current = false
      setPaused(false)
      startAudioFrom(Math.max(0, pausedSongTimeRef.current), 0.75)
    }
  }, [getCurrentSongTime, startAudioFrom, stopAudioSource])

  // Keyboard bindings
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return

      if (e.code === 'Escape') {
        e.preventDefault()
        togglePause()
        return
      }

      if (pausedRef.current) {
        if (e.code === 'KeyR') {
          e.preventDefault()
          initSession()
        } else if (e.code === 'KeyQ') {
          e.preventDefault()
          stopAudioSource()
          onExit()
        }
        return
      }

      if (e.code === 'Digit1' || e.code === 'Minus' || e.code === 'ArrowDown') {
        e.preventDefault()
        adjustSpeed(-0.2)
        return
      }
      if (e.code === 'Digit2' || e.code === 'Equal' || e.code === 'ArrowUp') {
        e.preventDefault()
        adjustSpeed(0.2)
        return
      }

      if (e.code === settingsRef.current.feverKey) {
        e.preventDefault()
        activateFeverIfReady()
        return
      }

      const laneIdx = laneKeys.indexOf(e.code)
      if (laneIdx !== -1) {
        e.preventDefault()
        handleLanePress(laneIdx)
      }
    }

    const onKeyUp = (e: KeyboardEvent) => {
      const laneIdx = laneKeys.indexOf(e.code)
      if (laneIdx !== -1) {
        e.preventDefault()
        handleLaneRelease(laneIdx)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [
    activateFeverIfReady,
    adjustSpeed,
    handleLanePress,
    handleLaneRelease,
    initSession,
    laneKeys,
    onExit,
    stopAudioSource,
    togglePause,
  ])

  // Start playback and high-FPS render/simulation loop
  useEffect(() => {
    initSession()

    let lastFrameTime = performance.now()
    let lastHudSync = 0

    const finishSong = () => {
      if (finishedRef.current) return
      finishedRef.current = true
      stopAudioSource()

      const st = statsRef.current
      const accuracy =
        st.judgedCount > 0 ? Number(((st.weightedSum / st.judgedCount) * 100).toFixed(2)) : 100
      const grade = calculateGrade(accuracy)
      const isPP = st.judges.BREAK === 0 && st.judges.MAX90 === 0 && st.judges.MAX70 === 0 && st.judges.MAX40 === 0 && st.judgedCount > 0
      const isMC = st.judges.BREAK === 0 && st.judgedCount > 0
      const badge = isPP ? 'PP' : isMC ? 'MC' : grade === 'F' ? 'FAIL' : 'CLEAR'

      const offsets = timingOffsetsRef.current
      const meanOffsetMs =
        offsets.length > 0
          ? Number((offsets.reduce((a, b) => a + b, 0) / offsets.length).toFixed(1))
          : 0

      onFinish({
        songId: song.id,
        mode: chart.mode,
        difficulty: chart.difficulty,
        score: st.score,
        accuracy,
        maxCombo: st.maxCombo,
        grade,
        badge,
        judges: { ...st.judges },
        playedAt: Date.now(),
        totalNotes: chart.noteCount,
        feverMax: st.feverMax,
        timingOffsetsMs: offsets,
        meanOffsetMs,
        isNewBest: false,
      })
    }

    const renderFrame = (now: number) => {
      rafRef.current = requestAnimationFrame(renderFrame)
      const dt = Math.min(0.05, (now - lastFrameTime) / 1000)
      lastFrameTime = now

      const canvas = canvasRef.current
      if (!canvas) return
      const ctx2d = canvas.getContext('2d')
      if (!ctx2d) return

      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const width = canvas.clientWidth
      const height = canvas.clientHeight
      if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
        canvas.width = Math.floor(width * dpr)
        canvas.height = Math.floor(height * dpr)
      }

      ctx2d.save()
      ctx2d.scale(dpr, dpr)

      const songTime = getCurrentSongTime()
      const st = statsRef.current

      // Update game simulation when not paused
      if (!pausedRef.current && !finishedRef.current) {
        // Fever timer countdown
        if (st.feverLevel > 1) {
          st.feverTimer -= dt
          if (st.feverTimer <= 0) {
            st.feverLevel = 1
            st.feverTimer = 0
          }
        }

        const notes = runtimeNotesRef.current

        for (let i = 0; i < notes.length; i++) {
          const n = notes[i]

          // Auto-play mode triggers crisp perfect hits automatically
          if (autoPlay && n.state === 'pending' && songTime >= n.time) {
            if (n.type === 'hold') {
              n.state = 'holding'
              n.lastHoldTick = n.time
            } else {
              n.state = 'hit'
            }
            keyDownRef.current[n.lane] = true
            setTimeout(() => {
              if (n.type === 'tap') keyDownRef.current[n.lane] = false
            }, 65)
            if (settingsRef.current.hitsoundEnabled) {
              audioManager.playHitsound(settingsRef.current.hitsoundVolume * 0.7)
            }
            applyJudgement('MAX100', n.lane, 0)
          }

          // Miss check for unhit notes past timing window
          if (n.state === 'pending' && (songTime - n.time) * 1000 > JUDGE_WINDOWS_MS.MISS) {
            n.state = 'missed'
            applyJudgement('BREAK', n.lane)
          }

          // Active long-note hold ticks & completion
          if (n.state === 'holding') {
            const endTime = n.time + n.duration
            if (songTime >= endTime) {
              n.state = 'hit'
              if (autoPlay) keyDownRef.current[n.lane] = false
              spawnSparks(n.lane, laneThemes[n.lane].fillTop, 10)
            } else if (songTime - n.lastHoldTick >= 0.13) {
              n.lastHoldTick += 0.13
              st.combo += 1
              if (st.combo > st.maxCombo) st.maxCombo = st.combo
              st.score += 60 * st.feverLevel
              st.comboPopTime = now
              laneFlashRef.current[n.lane] = 0.85
              spawnSparks(n.lane, laneThemes[n.lane].fillTop, 4)
            }
          }
        }

        // End of track detection
        if (songTime >= song.duration + 1.1) {
          finishSong()
        }
      }

      // Decay lane flashes & update sparks
      for (let l = 0; l < lanesCount; l++) {
        laneFlashRef.current[l] = Math.max(0, laneFlashRef.current[l] - dt * 4.5)
      }
      const sparks = sparksRef.current
      for (let i = sparks.length - 1; i >= 0; i--) {
        const sp = sparks[i]
        sp.life += dt
        if (sp.life >= sp.maxLife) {
          sparks.splice(i, 1)
          continue
        }
        sp.x += sp.vx * dt
        sp.y += sp.vy * dt
        sp.vy += 420 * dt
      }

      // ---------------- RENDERING ----------------
      ctx2d.clearRect(0, 0, width, height)

      // Layout metrics
      const laneW = Math.min(92, Math.max(60, (width * 0.42) / lanesCount))
      const highwayW = laneW * lanesCount
      const leftX = (width - highwayW) / 2
      const judgeY = height * 0.84
      const noteHeight = 17
      const pxPerSec = 145 * speedRef.current

      // 1. Live Reactive Audio Spectrum flanking the highway
      if (analyserRef.current && freqDataRef.current) {
        analyserRef.current.getByteFrequencyData(freqDataRef.current)
        const freq = freqDataRef.current
        const bars = 26
        const maxBarW = Math.max(48, leftX - 40)
        const barH = Math.max(4, (height * 0.64) / bars)
        const startY = height * 0.16

        for (let b = 0; b < bars; b++) {
          const val = (freq[b + 1] ?? 0) / 255
          const len = val * maxBarW * 0.85
          const y = startY + b * barH
          const alpha = 0.08 + val * 0.34
          const isGold = st.feverLevel >= 2 && b % 3 === 0
          ctx2d.fillStyle = isGold
            ? `rgba(255, 176, 32, ${alpha})`
            : `rgba(0, 212, 255, ${alpha})`

          // Left mirror spectrum
          ctx2d.fillRect(leftX - 18 - len, y, len, barH - 4)
          // Right mirror spectrum
          ctx2d.fillRect(leftX + highwayW + 18, y, len, barH - 4)
        }
      }

      // 2. Highway Track Body
      const feverActive = st.feverLevel >= 2
      const trackGrad = ctx2d.createLinearGradient(0, 0, 0, height)
      trackGrad.addColorStop(0, 'rgba(9, 13, 20, 0.94)')
      trackGrad.addColorStop(0.84, 'rgba(13, 18, 28, 0.96)')
      trackGrad.addColorStop(1, 'rgba(8, 11, 17, 0.98)')
      ctx2d.fillStyle = trackGrad
      ctx2d.fillRect(leftX, 0, highwayW, height)

      // Fever outer rail glow
      if (feverActive) {
        const railColor = st.feverLevel >= 4 ? 'rgba(255, 176, 32, 0.55)' : 'rgba(0, 216, 255, 0.5)'
        ctx2d.fillStyle = railColor
        ctx2d.fillRect(leftX - 4, 0, 4, height)
        ctx2d.fillRect(leftX + highwayW, 0, 4, height)
      } else {
        ctx2d.fillStyle = 'rgba(255, 255, 255, 0.14)'
        ctx2d.fillRect(leftX - 2, 0, 2, height)
        ctx2d.fillRect(leftX + highwayW, 0, 2, height)
      }

      // Subtle beat measure grid lines synced to song BPM
      const beatSec = 60 / Math.max(60, song.bpm)
      const visibleAheadSec = judgeY / pxPerSec + 0.2
      const firstBeat = Math.floor((songTime - 0.5 - song.beatOffset) / beatSec)
      const lastBeat = Math.ceil((songTime + visibleAheadSec - song.beatOffset) / beatSec)

      for (let b = firstBeat; b <= lastBeat; b++) {
        const bt = song.beatOffset + b * beatSec
        const y = judgeY - (bt - songTime) * pxPerSec
        if (y < 0 || y > judgeY) continue
        const isMeasure = b % 4 === 0
        ctx2d.fillStyle = isMeasure ? 'rgba(255, 255, 255, 0.16)' : 'rgba(255, 255, 255, 0.045)'
        ctx2d.fillRect(leftX, Math.round(y), highwayW, isMeasure ? 2 : 1)
      }

      // Lane vertical separators & active key beams
      for (let l = 0; l < lanesCount; l++) {
        const x = leftX + l * laneW
        if (l > 0) {
          const isCenterSplit = l === lanesCount / 2
          ctx2d.fillStyle = isCenterSplit
            ? 'rgba(255, 255, 255, 0.14)'
            : 'rgba(255, 255, 255, 0.055)'
          ctx2d.fillRect(x, 0, 1, height)
        }

        // Key press beam rising from judge line
        const isPressed = keyDownRef.current[l]
        const flash = laneFlashRef.current[l]
        const intensity = Math.max(isPressed ? 0.85 : 0, flash)
        if (intensity > 0.01) {
          const beamH = judgeY * 0.58
          const beamGrad = ctx2d.createLinearGradient(0, judgeY - beamH, 0, judgeY)
          beamGrad.addColorStop(0, 'rgba(0, 0, 0, 0)')
          beamGrad.addColorStop(1, laneThemes[l].beam)
          ctx2d.globalAlpha = intensity
          ctx2d.fillStyle = beamGrad
          ctx2d.fillRect(x + 1, judgeY - beamH, laneW - 2, beamH)
          ctx2d.globalAlpha = 1
        }
      }

      // 3. Judgement Line & Receptor Deck
      const judgeGrad = ctx2d.createLinearGradient(leftX, 0, leftX + highwayW, 0)
      judgeGrad.addColorStop(0, 'rgba(56, 232, 255, 0.85)')
      judgeGrad.addColorStop(0.5, feverActive ? 'rgba(255, 193, 69, 0.98)' : 'rgba(255, 255, 255, 0.95)')
      judgeGrad.addColorStop(1, 'rgba(56, 232, 255, 0.85)')
      ctx2d.fillStyle = judgeGrad
      ctx2d.fillRect(leftX, judgeY - 3, highwayW, 6)

      // 4. Render Notes (Long Notes first, then Tap Caps for clean overlap)
      const notes = runtimeNotesRef.current
      for (let i = 0; i < notes.length; i++) {
        const n = notes[i]
        if (n.state === 'hit') continue
        const endTime = n.time + n.duration
        if (n.time > songTime + visibleAheadSec) break
        if (endTime < songTime - 0.35) continue

        const theme = laneThemes[n.lane]
        const x = leftX + n.lane * laneW + 4
        const w = laneW - 8
        const headY =
          n.state === 'holding' ? judgeY : judgeY - (n.time - songTime) * pxPerSec
        const tailY = judgeY - (endTime - songTime) * pxPerSec

        ctx2d.globalAlpha = n.state === 'missed' ? 0.3 : 1

        // Hold body beam
        if (n.type === 'hold') {
          const topY = Math.max(-20, tailY)
          const botY = Math.min(height + 20, headY)
          const bodyH = Math.max(0, botY - topY)
          if (bodyH > 0) {
            const holdGrad = ctx2d.createLinearGradient(x, 0, x + w, 0)
            holdGrad.addColorStop(0, 'rgba(255, 255, 255, 0.14)')
            holdGrad.addColorStop(0.5, theme.fillBottom)
            holdGrad.addColorStop(1, 'rgba(255, 255, 255, 0.14)')
            ctx2d.fillStyle = holdGrad
            ctx2d.globalAlpha = n.state === 'missed' ? 0.2 : n.state === 'holding' ? 0.86 : 0.62
            ctx2d.fillRect(x + 5, topY, w - 10, bodyH)

            // Crisp side rails on hold note
            ctx2d.fillStyle = theme.fillTop
            ctx2d.fillRect(x + 5, topY, 2.5, bodyH)
            ctx2d.fillRect(x + w - 7.5, topY, 2.5, bodyH)

            // Tail cap
            ctx2d.globalAlpha = n.state === 'missed' ? 0.25 : 0.92
            ctx2d.fillStyle = theme.fillTop
            ctx2d.fillRect(x + 4, topY - 4, w - 8, 6)
          }
        }

        // Note Head (beveled arcade bar)
        if (headY >= -noteHeight && headY <= height + noteHeight) {
          ctx2d.globalAlpha = n.state === 'missed' ? 0.32 : 1
          const noteGrad = ctx2d.createLinearGradient(0, headY - noteHeight, 0, headY)
          noteGrad.addColorStop(0, theme.fillTop)
          noteGrad.addColorStop(1, theme.fillBottom)
          ctx2d.fillStyle = noteGrad
          ctx2d.beginPath()
          ctx2d.roundRect(x, headY - noteHeight / 2, w, noteHeight, 4)
          ctx2d.fill()

          // Top specular highlight
          ctx2d.fillStyle = 'rgba(255, 255, 255, 0.72)'
          ctx2d.fillRect(x + 3, headY - noteHeight / 2 + 1.5, w - 6, 3)
        }

        ctx2d.globalAlpha = 1
      }

      // 5. Key Receptor Pads below Judge Line
      for (let l = 0; l < lanesCount; l++) {
        const x = leftX + l * laneW
        const isPressed = keyDownRef.current[l]
        const theme = laneThemes[l]
        const padTop = judgeY + 6
        const padH = Math.max(54, height - padTop - 10)

        ctx2d.fillStyle = isPressed ? theme.beam : 'rgba(255, 255, 255, 0.03)'
        ctx2d.fillRect(x + 2, padTop, laneW - 4, padH)

        // Keycap highlight bar
        ctx2d.fillStyle = isPressed ? theme.fillTop : 'rgba(255, 255, 255, 0.14)'
        ctx2d.fillRect(x + 6, padTop + 4, laneW - 12, isPressed ? 6 : 3)

        // Keybind label
        ctx2d.font = '700 15px "JetBrains Mono", monospace'
        ctx2d.textAlign = 'center'
        ctx2d.textBaseline = 'middle'
        ctx2d.fillStyle = isPressed ? '#FFFFFF' : theme.keyLabel
        ctx2d.fillText(formatKeyCode(laneKeys[l]), x + laneW / 2, padTop + Math.min(38, padH * 0.5))
      }

      // 6. Hit Sparks
      for (const sp of sparks) {
        const alpha = 1 - sp.life / sp.maxLife
        ctx2d.globalAlpha = alpha
        ctx2d.fillStyle = sp.color
        ctx2d.beginPath()
        ctx2d.arc(sp.x, sp.y, sp.size * alpha, 0, Math.PI * 2)
        ctx2d.fill()
      }
      ctx2d.globalAlpha = 1

      // 7. Timing Error Bar (early/late visual guide under judge line)
      const barW = Math.min(220, highwayW * 0.65)
      const barX = leftX + (highwayW - barW) / 2
      const barY = judgeY + 68
      if (barY < height - 12) {
        ctx2d.fillStyle = 'rgba(255, 255, 255, 0.12)'
        ctx2d.fillRect(barX, barY, barW, 3)
        ctx2d.fillStyle = '#FFFFFF'
        ctx2d.fillRect(barX + barW / 2 - 1, barY - 4, 2, 11)

        const ticks = timingTicksRef.current
        for (let i = 0; i < ticks.length; i++) {
          const tk = ticks[i]
          const age = (now - tk.createdAt) / 1000
          if (age > 2.2) continue
          const ratio = Math.max(-1, Math.min(1, tk.offsetMs / 120))
          const tx = barX + barW / 2 + ratio * (barW / 2)
          ctx2d.globalAlpha = Math.max(0, 1 - age / 2.2)
          ctx2d.fillStyle = tk.color
          ctx2d.fillRect(tx - 1.5, barY - 5, 3, 13)
        }
        ctx2d.globalAlpha = 1
      }

      // 8. Center Highway Combo & Judgement Display
      const centerX = leftX + highwayW / 2

      if (st.combo >= 2) {
        const popAge = (now - st.comboPopTime) / 1000
        const scale = popAge < 0.1 ? 1 + (1 - popAge / 0.1) * 0.16 : 1

        ctx2d.save()
        ctx2d.translate(centerX, judgeY * 0.37)
        ctx2d.scale(scale, scale)

        ctx2d.font = '700 12px "Chakra Petch", sans-serif'
        ctx2d.textAlign = 'center'
        ctx2d.fillStyle = feverActive ? '#FFD166' : 'rgba(226, 232, 240, 0.72)'
        ctx2d.fillText(feverActive ? `FEVER x${st.feverLevel}  COMBO` : 'COMBO', 0, -34)

        ctx2d.font = '800 62px "JetBrains Mono", monospace'
        ctx2d.fillStyle = feverActive ? '#FFE08A' : '#FFFFFF'
        ctx2d.shadowColor = feverActive ? 'rgba(255, 176, 32, 0.45)' : 'rgba(0, 216, 255, 0.35)'
        ctx2d.shadowBlur = 18
        ctx2d.fillText(String(st.combo), 0, 16)
        ctx2d.restore()
      }

      if (st.lastJudge) {
        const judgeAge = (now - st.lastJudgeTime) / 1000
        if (judgeAge < 0.65) {
          const jAlpha = judgeAge > 0.42 ? 1 - (judgeAge - 0.42) / 0.23 : 1
          const jScale = judgeAge < 0.08 ? 1.18 - (judgeAge / 0.08) * 0.18 : 1

          ctx2d.save()
          ctx2d.globalAlpha = Math.max(0, jAlpha)
          ctx2d.translate(centerX, judgeY * 0.62)
          ctx2d.scale(jScale, jScale)

          ctx2d.font = '700 28px "Chakra Petch", sans-serif'
          ctx2d.textAlign = 'center'
          ctx2d.fillStyle = JUDGE_COLOR[st.lastJudge]
          ctx2d.shadowColor = JUDGE_COLOR[st.lastJudge]
          ctx2d.shadowBlur = 14
          ctx2d.fillText(JUDGE_LABEL[st.lastJudge], 0, 0)

          if (settingsRef.current.showFastSlow && st.lastFastSlow) {
            ctx2d.shadowBlur = 0
            ctx2d.font = '700 12px "JetBrains Mono", monospace'
            ctx2d.fillStyle = st.lastFastSlow === 'FAST' ? '#38E8FF' : '#FFB020'
            ctx2d.fillText(st.lastFastSlow, 0, 20)
          }
          ctx2d.restore()
        }
      }

      // Ready countdown during lead-in
      if (songTime < 0 && !pausedRef.current) {
        ctx2d.save()
        ctx2d.textAlign = 'center'
        ctx2d.font = '700 14px "Chakra Petch", sans-serif'
        ctx2d.fillStyle = '#38E8FF'
        ctx2d.fillText(autoPlay ? 'AUTO PLAY PREVIEW' : 'READY', centerX, judgeY * 0.44)
        ctx2d.font = '800 44px "JetBrains Mono", monospace'
        ctx2d.fillStyle = '#FFFFFF'
        ctx2d.fillText(String(Math.ceil(Math.abs(songTime))), centerX, judgeY * 0.52)
        ctx2d.restore()
      }

      ctx2d.restore()

      // Throttled React HUD state sync (~20Hz)
      if (now - lastHudSync > 50) {
        lastHudSync = now
        const acc =
          st.judgedCount > 0 ? Number(((st.weightedSum / st.judgedCount) * 100).toFixed(2)) : 100
        setHud({
          score: st.score,
          combo: st.combo,
          maxCombo: st.maxCombo,
          accuracy: acc,
          feverLevel: st.feverLevel,
          feverGauge: st.feverGauge,
          feverTimerRatio: st.feverLevel > 1 ? Math.max(0, st.feverTimer / FEVER_DURATION_SEC) : 0,
          progress: Math.max(0, Math.min(1, songTime / Math.max(1, song.duration))),
          speed: speedRef.current,
          speedToast: now < st.speedToastUntil ? st.speedToast : null,
          judges: { ...st.judges },
        })
      }
    }

    rafRef.current = requestAnimationFrame(renderFrame)

    return () => {
      cancelAnimationFrame(rafRef.current)
      stopAudioSource()
    }
  }, [
    applyJudgement,
    autoPlay,
    chart.difficulty,
    chart.mode,
    chart.noteCount,
    getCurrentSongTime,
    initSession,
    laneThemes,
    lanesCount,
    onFinish,
    song.bpm,
    song.beatOffset,
    song.duration,
    song.id,
    spawnSparks,
    stopAudioSource,
  ])

  const diffMeta = DIFFICULTY_META[chart.difficulty]

  return (
    <div className="play-screen" id="rhythm-play-screen">
      {/* Blurred Album Art / Dynamic Stage Background */}
      <div
        className="play-bg"
        style={{
          backgroundImage: song.coverUrl
            ? `url(${song.coverUrl})`
            : `radial-gradient(circle at 50% 35%, hsl(${song.accentHue}, 58%, 24%), #080b10 72%)`,
        }}
      />
      <div className="play-bg-dim" style={{ opacity: settings.bgaDim }} />

      {/* Top Slim Progress Bar */}
      <div className="play-progress-track">
        <div
          className="play-progress-fill"
          style={{ width: `${(hud.progress * 100).toFixed(2)}%` }}
        />
      </div>

      {/* Main High-FPS Canvas */}
      <canvas ref={canvasRef} className="play-canvas" id="rhythm-game-canvas" />

      {/* Left Side Telemetry HUD */}
      <aside className="play-hud-left">
        <div className="play-track-chip">
          <div className="play-mode-row">
            <span className="badge-mode">{chart.mode}</span>
            <span className="badge-diff" style={{ color: diffMeta.color }}>
              {diffMeta.label} ★{chart.level}
            </span>
            {autoPlay && <span className="badge-auto">AUTO</span>}
          </div>
          <div className="play-song-title">{song.title}</div>
          <div className="play-song-artist">
            {song.artist} · {song.bpm} BPM
          </div>
        </div>

        <div className="play-fever-panel">
          <div className="play-fever-header">
            <span className="play-fever-title">
              <Zap size={14} /> FEVER
            </span>
            <span
              className={`play-fever-mult ${hud.feverLevel >= 2 ? 'active' : ''}`}
            >
              x{hud.feverLevel}
            </span>
          </div>
          <div className="play-fever-bar">
            <div
              className={`play-fever-fill ${hud.feverLevel >= 2 ? 'active' : ''}`}
              style={{
                width: `${
                  hud.feverLevel >= 2 && hud.feverGauge < 100
                    ? Math.max(hud.feverGauge, hud.feverTimerRatio * 100)
                    : hud.feverGauge
                }%`,
              }}
            />
          </div>
          <div className="play-fever-hint">
            {settings.autoFever
              ? 'AUTO FEVER ON'
              : `PRESS ${formatKeyCode(settings.feverKey)} WHEN FULL`}
          </div>
        </div>

        <div className="play-judge-mini">
          <div>
            <span>MAX 100</span>
            <strong style={{ color: JUDGE_COLOR.MAX100 }}>{hud.judges.MAX100}</strong>
          </div>
          <div>
            <span>MAX 90</span>
            <strong style={{ color: JUDGE_COLOR.MAX90 }}>{hud.judges.MAX90}</strong>
          </div>
          <div>
            <span>MAX 70</span>
            <strong style={{ color: JUDGE_COLOR.MAX70 }}>{hud.judges.MAX70}</strong>
          </div>
          <div>
            <span>MAX 40</span>
            <strong style={{ color: JUDGE_COLOR.MAX40 }}>{hud.judges.MAX40}</strong>
          </div>
          <div>
            <span>BREAK</span>
            <strong style={{ color: JUDGE_COLOR.BREAK }}>{hud.judges.BREAK}</strong>
          </div>
        </div>
      </aside>

      {/* Right Side Score / Accuracy / Speed HUD */}
      <aside className="play-hud-right">
        <div className="play-score-block">
          <span className="hud-caption">SCORE</span>
          <strong className="hud-score">{hud.score.toLocaleString()}</strong>
        </div>

        <div className="play-acc-block">
          <span className="hud-caption">RATE</span>
          <strong className="hud-acc">{hud.accuracy.toFixed(2)}%</strong>
        </div>

        <div className="play-speed-block">
          <span className="hud-caption">SPEED (1 / 2)</span>
          <strong className="hud-speed">{hud.speed.toFixed(1)}x</strong>
        </div>

        <button
          type="button"
          className="btn-ghost-icon"
          id="btn-pause-game"
          onClick={togglePause}
          title="일시정지 (ESC)"
        >
          <Pause size={16} />
          <span>PAUSE</span>
        </button>
      </aside>

      {/* Speed Adjustment Toast */}
      {hud.speedToast && <div className="speed-toast">{hud.speedToast}</div>}

      {/* Pause Modal Overlay */}
      {paused && (
        <div className="modal-backdrop" id="pause-modal">
          <div className="pause-card">
            <div className="pause-eyebrow">PAUSED</div>
            <h2>{song.title}</h2>
            <p className="pause-meta">
              {chart.mode} · {diffMeta.fullName} ★{chart.level} · SPEED {hud.speed.toFixed(1)}x
            </p>
            <div className="pause-actions">
              <button
                type="button"
                className="btn-primary"
                id="btn-resume-play"
                onClick={togglePause}
              >
                <Play size={16} /> 계속하기 (ESC)
              </button>
              <button
                type="button"
                className="btn-secondary"
                id="btn-restart-play"
                onClick={initSession}
              >
                <RotateCcw size={16} /> 처음부터 다시 (R)
              </button>
              <button
                type="button"
                className="btn-danger"
                id="btn-exit-play"
                onClick={() => {
                  stopAudioSource()
                  onExit()
                }}
              >
                <LogOut size={16} /> 곡 선택으로 (Q)
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
