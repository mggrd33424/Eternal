import { useCallback, useEffect, useMemo, useState } from 'react'
import { Loader2 } from 'lucide-react'
import {
  DEFAULT_SETTINGS,
  recordKey,
  type ChartData,
  type Difficulty,
  type KeyMode,
  type PlayerSettings,
  type PlayResult,
  type ScoreRecord,
  type SongItem,
} from './types/game'
import {
  buildBuiltinSongs,
  importAudioFile,
  importViaDesktopDialog,
  loadPersistedStore,
  loadSongAudioBuffer,
  removeCustomSongAudio,
  savePersistedStore,
} from './storage/libraryStore'
import { audioManager } from './audio/audioManager'
import {
  generateBeatGridChart,
  generateChartFromAnalysis,
} from './audio/chartGenerator'
import { SongSelectScreen } from './components/SongSelectScreen'
import { RhythmCanvas } from './game/RhythmCanvas'
import { ResultScreen } from './components/ResultScreen'
import { SettingsModal } from './components/SettingsModal'
import { YouTubeImportModal } from './components/YouTubeImportModal'

type ScreenView = 'select' | 'play' | 'result'

export function App() {
  const [screen, setScreen] = useState<ScreenView>('select')
  const [builtinSongs, setBuiltinSongs] = useState<SongItem[]>([])
  const [customSongs, setCustomSongs] = useState<SongItem[]>([])
  const [records, setRecords] = useState<Record<string, ScoreRecord>>({})
  const [settings, setSettings] = useState<PlayerSettings>(DEFAULT_SETTINGS)

  const [selectedSongId, setSelectedSongId] = useState<string>('')
  const [mode, setMode] = useState<KeyMode>('4B')
  const [difficulty, setDifficulty] = useState<Difficulty>('HD')
  const [autoPlay, setAutoPlay] = useState(false)
  const [previewMuted, setPreviewMuted] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [ytModalOpen, setYtModalOpen] = useState(false)

  const [statusMessage, setStatusMessage] = useState<string | null>(
    'ETERNAL 사운드 엔진 초기화 중...',
  )
  const [errorToast, setErrorToast] = useState<string | null>(null)

  // Active play session state
  const [activeSession, setActiveSession] = useState<{
    song: SongItem
    chart: ChartData
    audioBuffer: AudioBuffer | null
    sessionKey: number
  } | null>(null)
  const [lastResult, setLastResult] = useState<PlayResult | null>(null)

  const allSongs = useMemo(
    () => [...customSongs, ...builtinSongs],
    [customSongs, builtinSongs],
  )

  // Initial hydration: load persisted library + synthesize built-in demo songs
  useEffect(() => {
    let cancelled = false
    const boot = async () => {
      try {
        const persisted = await loadPersistedStore()
        const builtins = buildBuiltinSongs()
        if (cancelled) return
        setCustomSongs(persisted.customSongs)
        setRecords(persisted.records)
        setSettings(persisted.settings)
        setBuiltinSongs(builtins)

        const firstId = persisted.customSongs[0]?.id ?? builtins[0]?.id ?? ''
        setSelectedSongId(firstId)
      } catch (err) {
        console.error('Initialization failed:', err)
        setErrorToast('초기화 중 오류가 발생했습니다.')
      } finally {
        if (!cancelled) setStatusMessage(null)
      }
    }
    void boot()
    return () => {
      cancelled = true
      audioManager.stopPreview()
    }
  }, [])

  // Persist helper
  const persistState = useCallback(
    (next: {
      customSongs?: SongItem[]
      records?: Record<string, ScoreRecord>
      settings?: PlayerSettings
    }) => {
      void savePersistedStore({
        customSongs: next.customSongs ?? customSongs,
        records: next.records ?? records,
        settings: next.settings ?? settings,
      })
    },
    [customSongs, records, settings],
  )

  // Song preview audio on Song Select (plays for builtin & local custom audio files)
  useEffect(() => {
    if (screen !== 'select' || previewMuted || settingsOpen || ytModalOpen) {
      audioManager.stopPreview()
      return
    }
    const song = allSongs.find((s) => s.id === selectedSongId)
    if (!song || song.source === 'youtube') {
      audioManager.stopPreview()
      return
    }

    let active = true
    const playPrev = async () => {
      try {
        const buf = await loadSongAudioBuffer(song)
        if (!active) return
        audioManager.startPreview(song.id, buf, settings.musicVolume)
      } catch {
        // ignore missing custom audio preview error
      }
    }
    void playPrev()

    return () => {
      active = false
    }
  }, [
    allSongs,
    previewMuted,
    screen,
    selectedSongId,
    settings.musicVolume,
    settingsOpen,
    ytModalOpen,
  ])

  const showTempError = useCallback((msg: string) => {
    setErrorToast(msg)
    window.setTimeout(() => {
      setErrorToast((cur) => (cur === msg ? null : cur))
    }, 4000)
  }, [])

  const handleUpdateSettings = useCallback(
    (next: PlayerSettings) => {
      setSettings(next)
      persistState({ settings: next })
    },
    [persistState],
  )

  const handleAdjustSpeed = useCallback(
    (delta: number) => {
      setSettings((prev) => {
        const nextSpeed = Number(
          Math.max(1.0, Math.min(9.0, prev.speed + delta)).toFixed(1),
        )
        const next = { ...prev, speed: nextSpeed }
        persistState({ settings: next })
        return next
      })
    },
    [persistState],
  )

  const handleDirectSpeedChange = useCallback(
    (newSpeed: number) => {
      setSettings((prev) => {
        const next = { ...prev, speed: newSpeed }
        persistState({ settings: next })
        return next
      })
    },
    [persistState],
  )

  const handleAdjustSongOffset = useCallback(
    (songId: string, deltaMs: number) => {
      const targetCustom = customSongs.find((s) => s.id === songId)
      if (targetCustom) {
        const nextList = customSongs.map((s) =>
          s.id === songId
            ? {
                ...s,
                customOffsetMs: Math.max(
                  -200,
                  Math.min(200, (s.customOffsetMs ?? 0) + deltaMs),
                ),
              }
            : s,
        )
        setCustomSongs(nextList)
        persistState({ customSongs: nextList })
      } else {
        setSettings((prev) => {
          const next = {
            ...prev,
            audioOffsetMs: Math.max(-200, Math.min(200, prev.audioOffsetMs + deltaMs)),
          }
          persistState({ settings: next })
          return next
        })
      }
    },
    [customSongs, persistState],
  )

  const handleImportFiles = useCallback(
    async (files: FileList | File[]) => {
      const fileArr = Array.from(files).filter(
        (f) =>
          /\.(mp3|wav|ogg|flac|m4a|aac|webm)$/i.test(f.name) ||
          f.type.startsWith('audio/'),
      )
      if (fileArr.length === 0) {
        showTempError('지원되는 오디오 파일(MP3, WAV, OGG, FLAC, M4A)을 선택해주세요.')
        return
      }

      const added: SongItem[] = []
      for (let i = 0; i < fileArr.length; i++) {
        const f = fileArr[i]
        setStatusMessage(
          `DSP 음원 분석 및 4B/6B 채보 생성 중 (${i + 1}/${fileArr.length}): ${f.name}`,
        )
        try {
          const song = await importAudioFile(f)
          added.push(song)
        } catch (err) {
          console.error('Import failed:', f.name, err)
          showTempError(
            `"${f.name}" 디코딩에 실패했습니다. 다른 오디오 포맷을 시도해보세요.`,
          )
        }
      }

      setStatusMessage(null)
      if (added.length > 0) {
        const nextCustom = [...added, ...customSongs]
        setCustomSongs(nextCustom)
        setSelectedSongId(added[0].id)
        persistState({ customSongs: nextCustom })
      }
    },
    [customSongs, persistState, showTempError],
  )

  const handlePickDesktopFiles = useCallback(async () => {
    setStatusMessage('데스크톱 파일 불러오기 및 자동 채보 분석 중...')
    try {
      const added = await importViaDesktopDialog()
      if (added.length > 0) {
        const nextCustom = [...added, ...customSongs]
        setCustomSongs(nextCustom)
        setSelectedSongId(added[0].id)
        persistState({ customSongs: nextCustom })
      }
    } catch (err) {
      console.error('Desktop import failed:', err)
      showTempError('음원 파일을 불러오는 중 오류가 발생했습니다.')
    } finally {
      setStatusMessage(null)
    }
  }, [customSongs, persistState, showTempError])

  const handleAddYouTubeSong = useCallback(
    (song: SongItem) => {
      const nextCustom = [song, ...customSongs]
      setCustomSongs(nextCustom)
      setSelectedSongId(song.id)
      persistState({ customSongs: nextCustom })
    },
    [customSongs, persistState],
  )

  const handleDeleteCustomSong = useCallback(
    async (song: SongItem) => {
      audioManager.stopPreview()
      await removeCustomSongAudio(song)
      const nextCustom = customSongs.filter((s) => s.id !== song.id)
      setCustomSongs(nextCustom)
      persistState({ customSongs: nextCustom })
      if (selectedSongId === song.id) {
        setSelectedSongId(nextCustom[0]?.id ?? builtinSongs[0]?.id ?? '')
      }
    },
    [builtinSongs, customSongs, persistState, selectedSongId],
  )

  const handleLaunchGame = useCallback(
    async (overrideSong?: SongItem) => {
      const song = overrideSong ?? allSongs.find((s) => s.id === selectedSongId)
      if (!song) return

      audioManager.getContext()
      audioManager.stopPreview()

      if (song.source === 'youtube' && song.youtubeId) {
        const chart = generateBeatGridChart({
          seed: song.youtubeId,
          bpm: song.bpm,
          beatOffset: song.beatOffset,
          duration: song.duration,
          mode,
          difficulty,
          patternStyle: song.patternStyle ?? 'balanced',
        })
        setActiveSession({
          song,
          chart,
          audioBuffer: null,
          sessionKey: Date.now(),
        })
        setScreen('play')
        return
      }

      setStatusMessage(`채보 준비 중: ${song.title} (${mode} ${difficulty})`)
      try {
        const audioBuffer = await loadSongAudioBuffer(song)
        const analysis = audioManager.ensureAnalysis(song.id, audioBuffer)
        const chart = generateChartFromAnalysis(analysis, mode, difficulty)

        setActiveSession({
          song,
          chart,
          audioBuffer,
          sessionKey: Date.now(),
        })
        setScreen('play')
      } catch (err) {
        console.error('Failed to launch song:', err)
        showTempError('음원을 재생할 수 없습니다. 파일을 다시 추가해주세요.')
      } finally {
        setStatusMessage(null)
      }
    },
    [allSongs, difficulty, mode, selectedSongId, showTempError],
  )

  const handleFinishPlay = useCallback(
    (result: PlayResult) => {
      let isNewBest = false
      if (!autoPlay) {
        const key = recordKey(result.songId, result.mode, result.difficulty)
        const prev = records[key]
        if (!prev || result.score > prev.score) {
          isNewBest = true
          const nextRecords: Record<string, ScoreRecord> = {
            ...records,
            [key]: {
              songId: result.songId,
              mode: result.mode,
              difficulty: result.difficulty,
              score: result.score,
              accuracy: result.accuracy,
              maxCombo: result.maxCombo,
              grade: result.grade,
              badge: result.badge,
              judges: result.judges,
              playedAt: result.playedAt,
            },
          }
          setRecords(nextRecords)
          persistState({ records: nextRecords })
        }
      }

      setLastResult({ ...result, isNewBest })
      setScreen('result')
    },
    [autoPlay, persistState, records],
  )

  return (
    <>
      <SongSelectScreen
        isActive={screen === 'select'}
        keyboardEnabled={screen === 'select' && !settingsOpen && !ytModalOpen}
        songs={allSongs}
        selectedSongId={selectedSongId}
        mode={mode}
        difficulty={difficulty}
        settings={settings}
        records={records}
        autoPlay={autoPlay}
        previewMuted={previewMuted}
        isImporting={Boolean(statusMessage)}
        onSelectSong={setSelectedSongId}
        onChangeMode={setMode}
        onChangeDifficulty={setDifficulty}
        onToggleAutoPlay={() => setAutoPlay((a) => !a)}
        onTogglePreviewMuted={() => setPreviewMuted((m) => !m)}
        onAdjustSpeed={handleAdjustSpeed}
        onAdjustSongOffset={handleAdjustSongOffset}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenYouTubeImport={() => setYtModalOpen(true)}
        onImportFiles={handleImportFiles}
        onPickDesktopFiles={handlePickDesktopFiles}
        onDeleteCustomSong={handleDeleteCustomSong}
        onLaunchGame={() => void handleLaunchGame()}
      />

      {screen === 'play' && activeSession && (
        <RhythmCanvas
          key={activeSession.sessionKey}
          song={activeSession.song}
          chart={activeSession.chart}
          audioBuffer={activeSession.audioBuffer}
          settings={settings}
          autoPlay={autoPlay}
          onSpeedChange={handleDirectSpeedChange}
          onFinish={handleFinishPlay}
          onExit={() => setScreen('select')}
        />
      )}

      {screen === 'result' && activeSession && lastResult && (
        <ResultScreen
          song={activeSession.song}
          result={lastResult}
          onRetry={() => void handleLaunchGame(activeSession.song)}
          onBack={() => setScreen('select')}
          onApplySuggestedOffset={(deltaMs) => {
            handleAdjustSongOffset(activeSession.song.id, deltaMs)
          }}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          settings={settings}
          onChange={handleUpdateSettings}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {ytModalOpen && (
        <YouTubeImportModal
          onAddSong={handleAddYouTubeSong}
          onClose={() => setYtModalOpen(false)}
        />
      )}

      {statusMessage && (
        <div className="analyzing-banner" id="status-banner">
          <Loader2 size={16} className="spin" color="var(--accent-cyan)" />
          <span>{statusMessage}</span>
        </div>
      )}

      {errorToast && (
        <div
          className="analyzing-banner"
          style={{ borderColor: 'var(--accent-crimson)', color: '#ff8ea1' }}
        >
          <span>{errorToast}</span>
        </div>
      )}
    </>
  )
}

export default App
