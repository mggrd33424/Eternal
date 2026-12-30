import React, { useEffect, useMemo } from 'react'
import { RotateCcw, ArrowLeft, Award, Sliders } from 'lucide-react'
import type { PlayResult, SongItem } from '../types/game'
import { DIFFICULTY_META, JUDGE_COLOR, JUDGE_LABEL } from '../game/constants'

interface ResultScreenProps {
  song: SongItem
  result: PlayResult
  onRetry: () => void
  onBack: () => void
  onApplySuggestedOffset: (deltaMs: number) => void
}

const GRADE_COLOR: Record<PlayResult['grade'], string> = {
  S: '#FFD166',
  A: '#38E8FF',
  B: '#38D9A9',
  C: '#FB923C',
  F: '#FF3B5C',
}

export const ResultScreen: React.FC<ResultScreenProps> = ({
  song,
  result,
  onRetry,
  onBack,
  onApplySuggestedOffset,
}) => {
  const diffMeta = DIFFICULTY_META[result.difficulty]

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'KeyR') {
        e.preventDefault()
        onRetry()
      } else if (e.code === 'Enter' || e.code === 'Escape') {
        e.preventDefault()
        onBack()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onBack, onRetry])

  // Build 25-bucket timing histogram from -125ms to +125ms
  const histogram = useMemo(() => {
    const buckets = new Array<number>(25).fill(0)
    for (const ms of result.timingOffsetsMs) {
      const clamped = Math.max(-124, Math.min(124, ms))
      const idx = Math.min(24, Math.max(0, Math.floor((clamped + 125) / 10)))
      buckets[idx] += 1
    }
    const maxCount = Math.max(1, ...buckets)
    return buckets.map((count, i) => ({
      count,
      ratio: count / maxCount,
      centerMs: -120 + i * 10,
    }))
  }, [result.timingOffsetsMs])

  const totalJudged = Math.max(
    1,
    result.judges.MAX100 +
      result.judges.MAX90 +
      result.judges.MAX70 +
      result.judges.MAX40 +
      result.judges.BREAK,
  )

  const badgeLabel =
    result.badge === 'PP'
      ? 'PERFECT PLAY'
      : result.badge === 'MC'
        ? 'MAX COMBO'
        : result.badge === 'CLEAR'
          ? 'STAGE CLEAR'
          : 'TRACK FAILED'

  const badgeBg =
    result.badge === 'PP'
      ? 'rgba(255, 209, 102, 0.2)'
      : result.badge === 'MC'
        ? 'rgba(0, 212, 255, 0.2)'
        : result.badge === 'CLEAR'
          ? 'rgba(56, 217, 169, 0.2)'
          : 'rgba(255, 59, 92, 0.2)'

  const badgeText =
    result.badge === 'PP'
      ? '#FFD166'
      : result.badge === 'MC'
        ? '#38E8FF'
        : result.badge === 'CLEAR'
          ? '#38D9A9'
          : '#FF3B5C'

  const suggestOffset = Math.abs(result.meanOffsetMs) >= 15 && result.timingOffsetsMs.length >= 12

  return (
    <div className="result-screen" id="result-screen">
      <div
        className="select-ambient-bg"
        style={{
          backgroundImage: song.coverUrl
            ? `url(${song.coverUrl})`
            : `radial-gradient(circle at 50% 40%, hsl(${song.accentHue}, 58%, 26%), #090c12 72%)`,
        }}
      />
      <div className="select-ambient-vignette" />

      <div className="result-card">
        <div className="result-top">
          <div className="result-song-block">
            {song.coverUrl ? (
              <img src={song.coverUrl} alt={song.title} className="result-cover" />
            ) : (
              <div
                className="result-cover"
                style={{
                  background: `linear-gradient(135deg, hsl(${song.accentHue}, 55%, 24%), #0d121c)`,
                }}
              />
            )}
            <div>
              <div className="play-mode-row">
                <span className="badge-mode">{result.mode}</span>
                <span className="badge-diff" style={{ color: diffMeta.color }}>
                  {diffMeta.fullName}
                </span>
                {result.isNewBest && (
                  <span
                    className="result-badge-pill"
                    style={{
                      background: 'rgba(255, 176, 32, 0.2)',
                      color: '#FFB020',
                    }}
                  >
                    <Award size={11} style={{ marginRight: 4, verticalAlign: -1 }} />
                    NEW RECORD
                  </span>
                )}
              </div>
              <h2>{song.title}</h2>
              <div className="showcase-artist" style={{ marginBottom: 0 }}>
                {song.artist} · {song.bpm} BPM
              </div>
            </div>
          </div>

          <div className="result-grade-wrap">
            <div style={{ textAlign: 'right' }}>
              <span
                className="result-badge-pill"
                style={{ background: badgeBg, color: badgeText }}
              >
                {badgeLabel}
              </span>
              <div
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: 22,
                  fontWeight: 800,
                  marginTop: 6,
                }}
              >
                {result.accuracy.toFixed(2)}%
              </div>
            </div>
            <div
              className="result-grade-letter"
              style={{ color: GRADE_COLOR[result.grade] }}
            >
              {result.grade}
            </div>
          </div>
        </div>

        <div className="result-grid">
          {/* Left: Score KPIs & Judge Breakdown */}
          <div className="result-panel">
            <div className="result-kpis">
              <div className="kpi-box">
                <span className="spec-label">SCORE</span>
                <span className="kpi-val">{result.score.toLocaleString()}</span>
              </div>
              <div className="kpi-box">
                <span className="spec-label">MAX COMBO</span>
                <span className="kpi-val" style={{ color: 'var(--accent-cyan)' }}>
                  {result.maxCombo}
                </span>
              </div>
              <div className="kpi-box">
                <span className="spec-label">MAX FEVER</span>
                <span className="kpi-val" style={{ color: 'var(--accent-amber)' }}>
                  x{result.feverMax}
                </span>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginTop: 6 }}>
              {(['MAX100', 'MAX90', 'MAX70', 'MAX40', 'BREAK'] as const).map((key) => {
                const count = result.judges[key]
                const pct = (count / totalJudged) * 100
                return (
                  <div key={key} className="judge-bar-row">
                    <span style={{ color: JUDGE_COLOR[key], fontWeight: 700 }}>
                      {JUDGE_LABEL[key]}
                    </span>
                    <div className="judge-bar-track">
                      <div
                        className="judge-bar-fill"
                        style={{
                          width: `${pct}%`,
                          background: JUDGE_COLOR[key],
                        }}
                      />
                    </div>
                    <strong style={{ textAlign: 'right' }}>{count}</strong>
                  </div>
                )
              })}
            </div>
          </div>

          {/* Right: Timing Error Distribution */}
          <div className="result-panel">
            <div className="density-header">
              <span>TIMING OFFSET DISTRIBUTION</span>
              <span>
                AVG:{' '}
                <strong style={{ color: 'var(--text-primary)' }}>
                  {result.meanOffsetMs > 0 ? `+${result.meanOffsetMs}` : result.meanOffsetMs} ms
                </strong>
              </span>
            </div>

            <div className="hist-chart">
              {histogram.map((bin, idx) => {
                const abs = Math.abs(bin.centerMs)
                const color =
                  abs <= 30
                    ? JUDGE_COLOR.MAX100
                    : abs <= 60
                      ? JUDGE_COLOR.MAX90
                      : abs <= 90
                        ? JUDGE_COLOR.MAX70
                        : JUDGE_COLOR.MAX40
                return (
                  <div
                    key={idx}
                    className="hist-col"
                    title={`${bin.centerMs}ms: ${bin.count}`}
                    style={{
                      height: `${Math.max(4, bin.ratio * 100)}%`,
                      background: bin.count > 0 ? color : 'rgba(255,255,255,0.06)',
                    }}
                  />
                )
              })}
            </div>
            <div className="hist-axis">
              <span>-120ms FAST</span>
              <span>0ms EXACT</span>
              <span>+120ms SLOW</span>
            </div>

            {suggestOffset && (
              <div
                style={{
                  marginTop: 8,
                  padding: '10px 12px',
                  borderRadius: 8,
                  background: 'rgba(0, 212, 255, 0.08)',
                  border: '1px solid rgba(0, 212, 255, 0.25)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  fontSize: 12,
                }}
              >
                <span style={{ color: 'var(--text-secondary)' }}>
                  평균 {result.meanOffsetMs > 0 ? '느리게(SLOW)' : '빠르게(FAST)'} 입력됨 → 싱크 보정 권장
                </span>
                <button
                  type="button"
                  className="btn-ghost-icon active"
                  onClick={() =>
                    onApplySuggestedOffset(Math.round(result.meanOffsetMs / 5) * 5)
                  }
                >
                  <Sliders size={12} /> {Math.round(result.meanOffsetMs / 5) * 5}ms 반영
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="result-actions">
          <button
            type="button"
            className="btn-secondary"
            id="btn-result-back"
            onClick={onBack}
          >
            <ArrowLeft size={16} /> 곡 선택으로 (ENTER)
          </button>
          <button
            type="button"
            className="btn-primary"
            id="btn-result-retry"
            onClick={onRetry}
          >
            <RotateCcw size={16} /> 다시 플레이 (R)
          </button>
        </div>
      </div>
    </div>
  )
}
