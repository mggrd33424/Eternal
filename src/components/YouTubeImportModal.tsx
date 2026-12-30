import React, { useCallback, useEffect, useRef, useState } from 'react'
import { X, Video, Activity, Check, AlertTriangle, Loader2, Sparkles } from 'lucide-react'
import type { PatternStyle, SongItem } from '../types/game'
import {
  describeYouTubeEmbedError,
  extractYouTubeVideoId,
  fetchYouTubeMeta,
  getYouTubeThumbnailUrl,
  loadYouTubeIframeAPI,
  type YouTubePlayerInstance,
} from '../audio/youtubeUtils'
import { createYouTubeSongItem } from '../storage/libraryStore'
import { audioManager } from '../audio/audioManager'
import { formatDuration } from '../game/constants'

interface YouTubeImportModalProps {
  onAddSong: (song: SongItem) => void
  onClose: () => void
}

const PATTERN_STYLES: Array<{ id: PatternStyle; label: string; desc: string }> = [
  { id: 'balanced', label: 'BALANCED', desc: '밸런스 표준' },
  { id: 'melodic', label: 'MELODIC', desc: '계단·롱노트' },
  { id: 'intense', label: 'INTENSE', desc: '트릴·동시치기' },
]

export const YouTubeImportModal: React.FC<YouTubeImportModalProps> = ({
  onAddSong,
  onClose,
}) => {
  const [urlInput, setUrlInput] = useState('')
  const [videoId, setVideoId] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [artist, setArtist] = useState('')
  const [coverUrl, setCoverUrl] = useState('')
  const [bpm, setBpm] = useState(128)
  const [beatOffset, setBeatOffset] = useState(0)
  const [duration, setDuration] = useState(180)
  const [patternStyle, setPatternStyle] = useState<PatternStyle>('balanced')

  const [loadingMeta, setLoadingMeta] = useState(false)
  const [embedError, setEmbedError] = useState<string | null>(null)
  const [urlError, setUrlError] = useState<string | null>(null)

  // Live BPM tapper state
  const [tapCount, setTapCount] = useState(0)
  const [tapFlash, setTapFlash] = useState(false)
  const tapTimesRef = useRef<Array<{ perfMs: number; videoSec: number }>>([])
  const previewContainerRef = useRef<HTMLDivElement | null>(null)
  const playerRef = useRef<YouTubePlayerInstance | null>(null)

  useEffect(() => {
    audioManager.stopPreview()
  }, [])

  const destroyPlayer = useCallback(() => {
    if (playerRef.current) {
      try {
        playerRef.current.destroy()
      } catch {
        // ignore
      }
      playerRef.current = null
    }
  }, [])

  // Mount live official YouTube IFrame preview whenever videoId changes
  useEffect(() => {
    destroyPlayer()
    setEmbedError(null)
    if (!videoId || !previewContainerRef.current) return

    let cancelled = false
    const mount = async () => {
      try {
        const YT = await loadYouTubeIframeAPI()
        if (cancelled || !previewContainerRef.current) return

        previewContainerRef.current.innerHTML = ''
        const hostEl = document.createElement('div')
        previewContainerRef.current.appendChild(hostEl)

        const originParam =
          window.location.origin && window.location.origin !== 'null'
            ? window.location.origin
            : undefined

        playerRef.current = new YT.Player(hostEl, {
          videoId,
          width: '100%',
          height: '100%',
          playerVars: {
            autoplay: 0,
            controls: 1,
            modestbranding: 1,
            rel: 0,
            playsinline: 1,
            ...(originParam ? { origin: originParam } : {}),
          },
          events: {
            onReady: (e) => {
              const dur = e.target.getDuration()
              if (dur && dur >= 20) {
                setDuration(Math.round(dur))
              }
            },
            onStateChange: (e) => {
              if (e.data === YT.PlayerState.PLAYING) {
                const dur = e.target.getDuration()
                if (dur && dur >= 20) {
                  setDuration(Math.round(dur))
                }
              }
            },
            onError: (e) => {
              setEmbedError(describeYouTubeEmbedError(e.data))
            },
          },
        })
      } catch (err) {
        if (!cancelled) {
          setEmbedError(
            err instanceof Error
              ? err.message
              : '유튜브 플레이어를 불러오지 못했습니다.',
          )
        }
      }
    }

    void mount()
    return () => {
      cancelled = true
      destroyPlayer()
    }
  }, [destroyPlayer, videoId])

  const loadFromUrl = useCallback(async (raw: string) => {
    setUrlError(null)
    const extracted = extractYouTubeVideoId(raw)
    if (!extracted) {
      setUrlError('올바른 유튜브 영상 주소를 입력해주세요. (예: https://www.youtube.com/watch?v=...)')
      return
    }

    setVideoId(extracted)
    setCoverUrl(getYouTubeThumbnailUrl(extracted))
    setTapCount(0)
    tapTimesRef.current = []
    setBeatOffset(0)
    setLoadingMeta(true)

    try {
      const meta = await fetchYouTubeMeta(extracted)
      setTitle(meta.title)
      setArtist(meta.artist)
      setCoverUrl(meta.thumbnailUrl)
    } finally {
      setLoadingMeta(false)
    }
  }, [])

  const handleTapBpm = useCallback(() => {
    const now = performance.now()
    const videoSec = playerRef.current?.getCurrentTime?.() ?? 0

    // Reset tap series if idle for more than 2.2 seconds
    const list = tapTimesRef.current
    if (list.length > 0 && now - list[list.length - 1].perfMs > 2200) {
      list.length = 0
    }

    list.push({ perfMs: now, videoSec })
    if (list.length > 10) list.shift()
    setTapCount(list.length)
    setTapFlash(true)
    window.setTimeout(() => setTapFlash(false), 90)
    audioManager.playHitsound(0.35, true)

    if (list.length >= 3) {
      let sumDiff = 0
      for (let i = 1; i < list.length; i++) {
        sumDiff += list[i].perfMs - list[i - 1].perfMs
      }
      const avgMs = sumDiff / (list.length - 1)
      if (avgMs >= 240 && avgMs <= 1100) {
        const computedBpm = Math.max(60, Math.min(240, Math.round(60000 / avgMs)))
        setBpm(computedBpm)

        // Compute beat phase relative to YouTube video clock so beat 1 aligns cleanly!
        if (videoSec > 0.2) {
          const beatPeriod = 60 / computedBpm
          const phase = ((videoSec % beatPeriod) + beatPeriod) % beatPeriod
          setBeatOffset(Number(phase.toFixed(3)))
        }
      }
    }
  }, [])

  // Allow pressing T key (when not typing in inputs) to tap BPM easily
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return
      }
      if (e.code === 'KeyT' && videoId && !e.repeat) {
        e.preventDefault()
        handleTapBpm()
      } else if (e.code === 'Escape') {
        e.preventDefault()
        destroyPlayer()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [destroyPlayer, handleTapBpm, onClose, videoId])

  const handleConfirmAdd = () => {
    if (!videoId) return
    const latestDur = playerRef.current?.getDuration?.()
    const finalDuration = latestDur && latestDur >= 20 ? Math.round(latestDur) : duration

    const song = createYouTubeSongItem({
      youtubeId: videoId,
      title: title || `YouTube Track (${videoId})`,
      artist: artist || 'YouTube',
      bpm,
      beatOffset,
      duration: finalDuration,
      coverUrl: coverUrl || getYouTubeThumbnailUrl(videoId),
      patternStyle,
    })

    destroyPlayer()
    onAddSong(song)
    onClose()
  }

  return (
    <div className="modal-backdrop" id="youtube-import-modal">
      <div className="settings-modal yt-modal">
        <div className="settings-header">
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <Video size={20} color="#FF3B5C" />
            YOUTUBE BGA 곡 추가
          </h2>
          <button
            type="button"
            className="btn-ghost-icon"
            id="btn-close-yt-modal"
            onClick={() => {
              destroyPlayer()
              onClose()
            }}
          >
            <X size={16} /> 닫기
          </button>
        </div>

        <div className="settings-body">
          {/* Step 1: URL Input */}
          <div className="yt-url-row">
            <input
              type="text"
              className="yt-input"
              id="yt-url-input"
              placeholder="YouTube 영상 주소 붙여넣기 (예: https://www.youtube.com/watch?v=...)"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              onPaste={(e) => {
                const pasted = e.clipboardData.getData('text')
                if (extractYouTubeVideoId(pasted)) {
                  setUrlInput(pasted)
                  void loadFromUrl(pasted)
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  void loadFromUrl(urlInput)
                }
              }}
            />
            <button
              type="button"
              className="btn-primary"
              id="btn-load-yt-url"
              onClick={() => void loadFromUrl(urlInput)}
              disabled={loadingMeta}
            >
              {loadingMeta ? <Loader2 size={15} className="spin" /> : '불러오기'}
            </button>
          </div>

          {urlError && <div className="yt-alert error">{urlError}</div>}

          {!videoId ? (
            <div className="yt-empty-guide">
              <Sparkles size={22} color="var(--accent-cyan)" />
              <div className="setting-label">
                공식 YouTube 임베드 플레이어로 뮤직비디오(BGA)와 함께 4B/6B 플레이
              </div>
              <p className="setting-desc" style={{ maxWidth: 500, lineHeight: 1.6 }}>
                유튜브 주소를 붙여넣으면 영상 제목과 썸네일을 자동으로 불러옵니다.
                미리듣기 영상을 틀고 <strong>박자에 맞춰 T 키(또는 탭 버튼)</strong>를 4~8번 누르면
                곡의 BPM과 첫 박자 싱크가 자동으로 맞춰집니다.
              </p>
            </div>
          ) : (
            <>
              {embedError && (
                <div className="yt-alert error">
                  <AlertTriangle size={15} style={{ flexShrink: 0 }} />
                  <span>{embedError}</span>
                </div>
              )}

              <div className="yt-workspace">
                {/* Left: Live YouTube Preview Player */}
                <div className="yt-preview-col">
                  <div className="yt-player-frame" ref={previewContainerRef} />
                  <div className="yt-tap-bar">
                    <button
                      type="button"
                      id="btn-tap-bpm"
                      className={`btn-tap-bpm ${tapFlash ? 'flash' : ''}`}
                      onClick={handleTapBpm}
                    >
                      <Activity size={16} /> 박자 탭 (T 키 / 클릭)
                    </button>
                    <div className="yt-tap-meta">
                      <span>탭 횟수: {tapCount}회</span>
                      <span>
                        박자 위상: {Math.round(beatOffset * 1000)}ms
                      </span>
                    </div>
                  </div>
                </div>

                {/* Right: Track Metadata & BPM/Style Config */}
                <div className="yt-meta-col">
                  <div className="yt-field">
                    <label htmlFor="yt-title-input">곡 제목</label>
                    <input
                      id="yt-title-input"
                      type="text"
                      className="yt-input"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                    />
                  </div>

                  <div className="yt-field">
                    <label htmlFor="yt-artist-input">아티스트 / 채널</label>
                    <input
                      id="yt-artist-input"
                      type="text"
                      className="yt-input"
                      value={artist}
                      onChange={(e) => setArtist(e.target.value)}
                    />
                  </div>

                  <div className="yt-field-row">
                    <div className="yt-field" style={{ flex: 1 }}>
                      <label htmlFor="yt-bpm-input">BPM (60~240)</label>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <input
                          id="yt-bpm-input"
                          type="number"
                          min={60}
                          max={240}
                          className="yt-input"
                          value={bpm}
                          onChange={(e) =>
                            setBpm(Math.max(60, Math.min(240, Number(e.target.value) || 120)))
                          }
                        />
                        <button
                          type="button"
                          className="btn-ghost-icon"
                          title="BPM 절반"
                          onClick={() => setBpm((b) => Math.max(60, Math.round(b / 2)))}
                        >
                          ÷2
                        </button>
                        <button
                          type="button"
                          className="btn-ghost-icon"
                          title="BPM 2배"
                          onClick={() => setBpm((b) => Math.min(240, Math.round(b * 2)))}
                        >
                          ×2
                        </button>
                      </div>
                    </div>

                    <div className="yt-field" style={{ width: 112 }}>
                      <label htmlFor="yt-dur-input">길이 ({formatDuration(duration)})</label>
                      <input
                        id="yt-dur-input"
                        type="number"
                        min={30}
                        max={600}
                        className="yt-input"
                        value={duration}
                        onChange={(e) =>
                          setDuration(Math.max(30, Math.min(600, Number(e.target.value) || 180)))
                        }
                      />
                    </div>
                  </div>

                  <div className="yt-field">
                    <label>채보 패턴 성향</label>
                    <div className="yt-style-grid">
                      {PATTERN_STYLES.map((st) => (
                        <button
                          key={st.id}
                          type="button"
                          className={`yt-style-btn ${patternStyle === st.id ? 'active' : ''}`}
                          onClick={() => setPatternStyle(st.id)}
                        >
                          <strong>{st.label}</strong>
                          <span>{st.desc}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="yt-footer-actions">
                <span className="setting-desc">
                  추가 후에도 곡 선택 화면의 SYNC 버튼(±5ms)으로 미세 싱크를 조절할 수 있습니다.
                </span>
                <button
                  type="button"
                  className="btn-primary"
                  id="btn-confirm-add-yt"
                  onClick={handleConfirmAdd}
                  disabled={Boolean(embedError)}
                >
                  <Check size={16} /> 라이브러리에 추가 (4B/6B 생성)
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
