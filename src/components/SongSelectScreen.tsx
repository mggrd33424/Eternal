import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Play,
  Plus,
  Settings,
  Search,
  Volume2,
  VolumeX,
  Trash2,
  Music2,
  Upload,
  Maximize2,
  Bot,
  Video,
} from 'lucide-react'
import {
  chartKey,
  recordKey,
  type Difficulty,
  type KeyMode,
  type PlayerSettings,
  type ScoreRecord,
  type SongItem,
} from '../types/game'
import { DIFFICULTY_META, formatDuration, formatKeyCode } from '../game/constants'

interface SongSelectScreenProps {
  isActive: boolean
  keyboardEnabled: boolean
  songs: SongItem[]
  selectedSongId: string
  mode: KeyMode
  difficulty: Difficulty
  settings: PlayerSettings
  records: Record<string, ScoreRecord>
  autoPlay: boolean
  previewMuted: boolean
  isImporting: boolean
  onSelectSong: (songId: string) => void
  onChangeMode: (mode: KeyMode) => void
  onChangeDifficulty: (diff: Difficulty) => void
  onToggleAutoPlay: () => void
  onTogglePreviewMuted: () => void
  onAdjustSpeed: (delta: number) => void
  onAdjustSongOffset: (songId: string, deltaMs: number) => void
  onOpenSettings: () => void
  onOpenYouTubeImport: () => void
  onImportFiles: (files: FileList | File[]) => void
  onPickDesktopFiles: () => void
  onDeleteCustomSong: (song: SongItem) => void
  onLaunchGame: () => void
}

const DIFFS: Difficulty[] = ['NM', 'HD', 'MX', 'SC']

export const SongSelectScreen: React.FC<SongSelectScreenProps> = ({
  isActive,
  keyboardEnabled,
  songs,
  selectedSongId,
  mode,
  difficulty,
  settings,
  records,
  autoPlay,
  previewMuted,
  isImporting,
  onSelectSong,
  onChangeMode,
  onChangeDifficulty,
  onToggleAutoPlay,
  onTogglePreviewMuted,
  onAdjustSpeed,
  onAdjustSongOffset,
  onOpenSettings,
  onOpenYouTubeImport,
  onImportFiles,
  onPickDesktopFiles,
  onDeleteCustomSong,
  onLaunchGame,
}) => {
  const [filter, setFilter] = useState<'all' | 'custom' | 'builtin'>('all')
  const [query, setQuery] = useState('')
  const [isDragging, setIsDragging] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const dragDepthRef = useRef(0)

  const filteredSongs = useMemo(() => {
    const q = query.trim().toLowerCase()
    return songs.filter((s) => {
      if (filter === 'custom' && s.source === 'builtin') return false
      if (filter === 'builtin' && s.source !== 'builtin') return false
      if (!q) return true
      return (
        s.title.toLowerCase().includes(q) ||
        s.artist.toLowerCase().includes(q) ||
        s.genre.toLowerCase().includes(q)
      )
    })
  }, [songs, filter, query])

  const selectedSong =
    songs.find((s) => s.id === selectedSongId) ?? filteredSongs[0] ?? songs[0]

  const currentSummary = selectedSong
    ? selectedSong.summaries[chartKey(mode, difficulty)]
    : undefined
  const currentRecord = selectedSong
    ? records[recordKey(selectedSong.id, mode, difficulty)]
    : undefined

  // Arcade keyboard navigation on Song Select
  useEffect(() => {
    if (!keyboardEnabled) return
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return
      }

      if (e.code === 'ArrowDown' || e.code === 'ArrowUp') {
        e.preventDefault()
        if (filteredSongs.length === 0) return
        const curIdx = filteredSongs.findIndex((s) => s.id === selectedSong?.id)
        const nextIdx =
          e.code === 'ArrowDown'
            ? (curIdx + 1) % filteredSongs.length
            : (curIdx - 1 + filteredSongs.length) % filteredSongs.length
        onSelectSong(filteredSongs[nextIdx].id)
      } else if (e.code === 'ArrowRight' || e.code === 'ArrowLeft') {
        e.preventDefault()
        const idx = DIFFS.indexOf(difficulty)
        const nextIdx =
          e.code === 'ArrowRight'
            ? (idx + 1) % DIFFS.length
            : (idx - 1 + DIFFS.length) % DIFFS.length
        onChangeDifficulty(DIFFS[nextIdx])
      } else if (e.code === 'Tab') {
        e.preventDefault()
        onChangeMode(mode === '4B' ? '6B' : '4B')
      } else if (e.code === 'Enter' && selectedSong && !isImporting) {
        e.preventDefault()
        onLaunchGame()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    difficulty,
    filteredSongs,
    isImporting,
    keyboardEnabled,
    mode,
    onChangeDifficulty,
    onChangeMode,
    onLaunchGame,
    onSelectSong,
    selectedSong,
  ])

  const handleImportClick = () => {
    if (window.eternalDesktop) {
      onPickDesktopFiles()
    } else {
      fileInputRef.current?.click()
    }
  }

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault()
    dragDepthRef.current += 1
    setIsDragging(true)
  }

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault()
    dragDepthRef.current -= 1
    if (dragDepthRef.current <= 0) {
      dragDepthRef.current = 0
      setIsDragging(false)
    }
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    dragDepthRef.current = 0
    setIsDragging(false)
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onImportFiles(e.dataTransfer.files)
    }
  }

  const activeKeys = mode === '4B' ? settings.keys4B : settings.keys6B
  const diffMeta = DIFFICULTY_META[difficulty]

  return (
    <div
      className="select-shell"
      id="song-select-screen"
      style={{ display: isActive ? 'flex' : 'none' }}
      onDragEnter={handleDragEnter}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Hidden browser file picker */}
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.ogg,.flac,.m4a,.aac"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onImportFiles(e.target.files)
            e.target.value = ''
          }
        }}
      />

      {/* Dynamic Ambient Backdrop */}
      {selectedSong && (
        <div
          className="select-ambient-bg"
          style={{
            backgroundImage: selectedSong.coverUrl
              ? `url(${selectedSong.coverUrl})`
              : `radial-gradient(circle at 30% 35%, hsl(${selectedSong.accentHue}, 62%, 28%), #090c12 72%)`,
          }}
        />
      )}
      <div className="select-ambient-vignette" />

      {/* Top Broadcast Navigation */}
      <header className="top-bar">
        <div className="brand-group">
          <div className="brand-mark">
            <h1>ETERNAL</h1>
            <span className="brand-sub">CUSTOM RHYTHM ENGINE</span>
          </div>

          <div className="mode-switch" role="tablist" aria-label="키 모드 선택">
            <button
              type="button"
              id="btn-mode-4b"
              className={`mode-pill ${mode === '4B' ? 'active' : ''}`}
              onClick={() => onChangeMode('4B')}
            >
              4B TUNES
            </button>
            <button
              type="button"
              id="btn-mode-6b"
              className={`mode-pill ${mode === '6B' ? 'active' : ''}`}
              onClick={() => onChangeMode('6B')}
            >
              6B TUNES
            </button>
          </div>
        </div>

        <div className="top-actions">
          <button
            type="button"
            className="btn-import-yt"
            id="btn-open-yt-import"
            onClick={onOpenYouTubeImport}
            disabled={isImporting}
          >
            <Video size={16} /> 유튜브 URL 추가
          </button>

          <button
            type="button"
            className="btn-import-song"
            id="btn-import-song"
            onClick={handleImportClick}
            disabled={isImporting}
          >
            <Plus size={16} /> 음원 파일 추가
          </button>

          <button
            type="button"
            className={`btn-ghost-icon ${!previewMuted ? 'active' : ''}`}
            id="btn-toggle-preview-mute"
            onClick={onTogglePreviewMuted}
            title="미리듣기 켜기/끄기"
          >
            {previewMuted ? <VolumeX size={15} /> : <Volume2 size={15} />}
          </button>

          <button
            type="button"
            className="btn-ghost-icon"
            id="btn-open-settings"
            onClick={onOpenSettings}
          >
            <Settings size={15} /> 설정 / 싱크
          </button>

          {window.eternalDesktop && (
            <button
              type="button"
              className="btn-ghost-icon"
              id="btn-toggle-fullscreen"
              onClick={() => window.eternalDesktop?.toggleFullscreen()}
              title="전체화면 전환"
            >
              <Maximize2 size={15} />
            </button>
          )}
        </div>
      </header>

      {/* Main Split Stage */}
      <main className="select-main">
        {/* Left: Selected Track Showcase */}
        {selectedSong && (
          <section className="showcase-panel" aria-label="선택된 곡 정보">
            <div className="showcase-hero">
              <div className="jacket-frame">
                {selectedSong.coverUrl ? (
                  <img src={selectedSong.coverUrl} alt={selectedSong.title} />
                ) : (
                  <div
                    className="jacket-generated"
                    style={{
                      background: `linear-gradient(145deg, hsl(${selectedSong.accentHue}, 52%, 22%), #0b0f18 82%)`,
                    }}
                  >
                    <div className="jacket-vinyl-ring">
                      <Music2 size={32} color="rgba(255,255,255,0.8)" />
                    </div>
                    <span
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: 11,
                        color: 'rgba(255,255,255,0.65)',
                      }}
                    >
                      {selectedSong.bpm} BPM
                    </span>
                  </div>
                )}
                <span
                  className="jacket-badge-tag"
                  style={
                    selectedSong.source === 'youtube'
                      ? { color: '#ff6b81', borderColor: 'rgba(255, 59, 92, 0.4)' }
                      : undefined
                  }
                >
                  {selectedSong.source === 'youtube'
                    ? 'YOUTUBE BGA'
                    : selectedSong.source === 'custom'
                      ? 'CUSTOM AUDIO'
                      : 'ORIGINAL'}
                </span>
              </div>

              <div className="showcase-info">
                <div>
                  <div className="showcase-meta-top">
                    <span className="genre-label">{selectedSong.genre}</span>
                    {selectedSong.source !== 'builtin' && (
                      <button
                        type="button"
                        className="btn-ghost-icon"
                        id="btn-delete-custom-song"
                        onClick={() => onDeleteCustomSong(selectedSong)}
                        title="라이브러리에서 삭제"
                      >
                        <Trash2 size={13} /> 삭제
                      </button>
                    )}
                  </div>

                  <h2 className="showcase-title">{selectedSong.title}</h2>
                  <div className="showcase-artist">{selectedSong.artist}</div>
                </div>

                <div className="showcase-specs">
                  <div className="spec-item">
                    <span className="spec-label">BPM</span>
                    <span className="spec-value">{selectedSong.bpm}</span>
                  </div>
                  <div className="spec-item">
                    <span className="spec-label">LENGTH</span>
                    <span className="spec-value">
                      {formatDuration(selectedSong.duration)}
                    </span>
                  </div>
                  <div className="spec-item">
                    <span className="spec-label">NOTES</span>
                    <span className="spec-value">
                      {currentSummary?.noteCount ?? 0}
                    </span>
                  </div>
                  <div className="spec-item">
                    <span className="spec-label">LONG</span>
                    <span className="spec-value">
                      {currentSummary?.longNoteCount ?? 0}
                    </span>
                  </div>
                  <div className="spec-item">
                    <span className="spec-label">PEAK NPS</span>
                    <span className="spec-value" style={{ color: diffMeta.color }}>
                      {currentSummary?.peakNps.toFixed(1) ?? '0.0'}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Difficulty Selection (NM / HD / MX / SC) */}
            <div className="diff-section">
              <div className="diff-grid" role="radiogroup" aria-label="난이도 선택">
                {DIFFS.map((d) => {
                  const meta = DIFFICULTY_META[d]
                  const sum = selectedSong.summaries[chartKey(mode, d)]
                  const isActive = difficulty === d
                  return (
                    <button
                      key={d}
                      type="button"
                      id={`btn-diff-${d.toLowerCase()}`}
                      className={`diff-btn ${isActive ? 'active' : ''}`}
                      style={{ ['--diff-color' as string]: meta.color }}
                      onClick={() => onChangeDifficulty(d)}
                    >
                      <div className="diff-btn-top">
                        <span className="diff-code" style={{ color: meta.color }}>
                          {meta.label}
                        </span>
                        <span className="diff-star">★{sum?.level ?? 1}</span>
                      </div>
                      <span className="diff-notes-sub">
                        {sum ? `${sum.noteCount} notes · ${sum.avgNps} nps` : 'AUTO'}
                      </span>
                    </button>
                  )
                })}
              </div>

              {/* Density Profile & High Score */}
              <div className="chart-telemetry">
                <div className="density-box">
                  <div className="density-header">
                    <span>AUTO-CHART NOTE DENSITY ({mode} · {difficulty})</span>
                    <span>KEYS: {activeKeys.map(formatKeyCode).join(' ')}</span>
                  </div>
                  <div className="density-bars">
                    {(currentSummary?.densityProfile ?? []).map((val, i) => (
                      <div
                        key={i}
                        className="density-bar"
                        style={{
                          height: `${Math.max(8, val * 100)}%`,
                          background:
                            val > 0.78
                              ? diffMeta.color
                              : 'rgba(0, 212, 255, 0.58)',
                        }}
                      />
                    ))}
                  </div>
                </div>

                <div className="record-box">
                  {currentRecord ? (
                    <>
                      <div
                        className="record-grade"
                        style={{
                          color:
                            currentRecord.grade === 'S'
                              ? '#FFD166'
                              : currentRecord.grade === 'A'
                                ? '#38E8FF'
                                : '#38D9A9',
                        }}
                      >
                        {currentRecord.grade}
                      </div>
                      <div className="record-details">
                        <span className="spec-label">BEST RECORD · {currentRecord.badge}</span>
                        <span className="record-score">
                          {currentRecord.score.toLocaleString()}
                        </span>
                        <span className="record-sub">
                          {currentRecord.accuracy.toFixed(2)}% · {currentRecord.maxCombo} COMBO
                        </span>
                      </div>
                    </>
                  ) : (
                    <div className="record-empty">
                      아직 플레이 기록이 없습니다.
                      <br />
                      ENTER 키로 바로 시작하세요!
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Bottom Launch Bar */}
            <div className="launch-strip">
              <div className="quick-tuners">
                <div className="stepper-control">
                  <span className="stepper-label">SPEED</span>
                  <button
                    type="button"
                    className="stepper-btn"
                    onClick={() => onAdjustSpeed(-0.2)}
                  >
                    -
                  </button>
                  <span className="stepper-val">{settings.speed.toFixed(1)}x</span>
                  <button
                    type="button"
                    className="stepper-btn"
                    onClick={() => onAdjustSpeed(0.2)}
                  >
                    +
                  </button>
                </div>

                <div className="stepper-control">
                  <span className="stepper-label">SYNC</span>
                  <button
                    type="button"
                    className="stepper-btn"
                    onClick={() => onAdjustSongOffset(selectedSong.id, -5)}
                  >
                    -
                  </button>
                  <span className="stepper-val">
                    {((selectedSong.customOffsetMs ?? 0) + settings.audioOffsetMs) > 0
                      ? `+${(selectedSong.customOffsetMs ?? 0) + settings.audioOffsetMs}`
                      : (selectedSong.customOffsetMs ?? 0) + settings.audioOffsetMs}
                    ms
                  </span>
                  <button
                    type="button"
                    className="stepper-btn"
                    onClick={() => onAdjustSongOffset(selectedSong.id, 5)}
                  >
                    +
                  </button>
                </div>

                <button
                  type="button"
                  id="btn-toggle-autoplay"
                  className={`btn-ghost-icon ${autoPlay ? 'active' : ''}`}
                  onClick={onToggleAutoPlay}
                  title="자동 연주 미리보기 (기록 미저장)"
                >
                  <Bot size={14} /> AUTO {autoPlay ? 'ON' : 'OFF'}
                </button>
              </div>

              <button
                type="button"
                className="btn-primary btn-launch"
                id="btn-start-play"
                onClick={onLaunchGame}
                disabled={isImporting}
              >
                <Play size={17} fill="currentColor" /> PLAY TRACK
              </button>
            </div>
          </section>
        )}

        {/* Right: Song Library List */}
        <section className="songlist-panel" aria-label="곡 목록">
          <div className="songlist-header">
            <div className="songlist-tabs-row">
              <div className="filter-tabs">
                <button
                  type="button"
                  className={`filter-tab ${filter === 'all' ? 'active' : ''}`}
                  onClick={() => setFilter('all')}
                >
                  ALL ({songs.length})
                </button>
                <button
                  type="button"
                  className={`filter-tab ${filter === 'custom' ? 'active' : ''}`}
                  onClick={() => setFilter('custom')}
                >
                  MY SONGS ({songs.filter((s) => s.source !== 'builtin').length})
                </button>
                <button
                  type="button"
                  className={`filter-tab ${filter === 'builtin' ? 'active' : ''}`}
                  onClick={() => setFilter('builtin')}
                >
                  ORIGINAL
                </button>
              </div>
              <span className="track-count-text">{mode} MODE</span>
            </div>

            <div className="search-input-wrap">
              <Search size={14} />
              <input
                type="text"
                className="search-input"
                id="song-search-input"
                placeholder="곡 제목, 아티스트 검색..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </div>

          <div className="songlist-scroll">
            {filteredSongs.map((song) => {
              const isSelected = song.id === selectedSong?.id
              const sum = song.summaries[chartKey(mode, difficulty)]
              const rec = records[recordKey(song.id, mode, difficulty)]
              return (
                <button
                  key={song.id}
                  type="button"
                  className={`song-row ${isSelected ? 'selected' : ''}`}
                  onClick={() => onSelectSong(song.id)}
                  onDoubleClick={onLaunchGame}
                >
                  <div className="song-thumb">
                    {song.coverUrl ? (
                      <img src={song.coverUrl} alt="" />
                    ) : (
                      <Music2
                        size={18}
                        color={`hsl(${song.accentHue}, 75%, 65%)`}
                      />
                    )}
                  </div>
                  <div className="song-row-info">
                    <div className="song-row-title">{song.title}</div>
                    <div className="song-row-meta">
                      {song.artist} · {formatDuration(song.duration)}
                    </div>
                  </div>
                  <div className="song-row-right">
                    <span className="song-row-bpm">{song.bpm} BPM</span>
                    {rec && (
                      <span
                        style={{
                          fontFamily: 'var(--font-display)',
                          fontWeight: 700,
                          fontSize: 13,
                          color: rec.grade === 'S' ? '#FFD166' : '#38E8FF',
                        }}
                      >
                        {rec.grade}
                      </span>
                    )}
                    <span
                      className="song-row-lv"
                      style={{ color: diffMeta.color }}
                    >
                      ★{sum?.level ?? 1}
                    </span>
                  </div>
                </button>
              )
            })}

            {filteredSongs.length === 0 && (
              <div
                style={{
                  padding: '32px 16px',
                  textAlign: 'center',
                  color: 'var(--text-muted)',
                  fontSize: 13,
                }}
              >
                조건에 맞는 곡이 없습니다. 상단 버튼으로 MP3/WAV 파일을 추가해보세요!
              </div>
            )}
          </div>

          <div className="songlist-drop-hint">
            <Upload size={16} color="var(--accent-amber)" />
            <span>
              <strong>MP3 · WAV · OGG · FLAC</strong> 파일을 이 창에 끌어다 놓으면 자동으로
              BPM과 채보(4B/6B)가 생성됩니다.
            </span>
          </div>
        </section>
      </main>

      {/* Footer Key Guide */}
      <footer className="select-footer">
        <div className="footer-hints">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> 곡 이동
          </span>
          <span>
            <kbd>←</kbd>
            <kbd>→</kbd> 난이도
          </span>
          <span>
            <kbd>TAB</kbd> 4B/6B 전환
          </span>
          <span>
            <kbd>ENTER</kbd> 플레이 시작
          </span>
        </div>
        <span>
          {window.eternalDesktop ? 'DESKTOP APP MODE' : 'WEB PREVIEW MODE'} · AUTO-CHART DSP v1.0
        </span>
      </footer>

      {/* Drag & Drop Overlay */}
      {isDragging && (
        <div className="drag-overlay">
          <div className="drag-overlay-box">
            <Upload size={42} color="var(--accent-cyan)" />
            <h2>음원 파일을 여기에 놓으세요</h2>
            <p>
              MP3, WAV, OGG, FLAC, M4A 파일을 자동 분석하여 4B/6B 난이도별 채보를 즉시 생성합니다.
            </p>
          </div>
        </div>
      )}
    </div>
  )
}
