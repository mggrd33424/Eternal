import React, { useEffect, useRef, useState } from 'react'
import { X, RotateCcw, Sliders, Keyboard, Activity } from 'lucide-react'
import { DEFAULT_SETTINGS, type PlayerSettings } from '../types/game'
import { formatKeyCode } from '../game/constants'
import { audioManager } from '../audio/audioManager'

interface SettingsModalProps {
  settings: PlayerSettings
  onChange: (next: PlayerSettings) => void
  onClose: () => void
}

type TabId = 'gameplay' | 'keys' | 'calibration'

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  onChange,
  onClose,
}) => {
  const [tab, setTab] = useState<TabId>('gameplay')
  const [listeningSlot, setListeningSlot] = useState<{
    group: '4B' | '6B' | 'FEVER'
    index: number
  } | null>(null)

  // Sync Calibration state
  const [calibrating, setCalibrating] = useState(false)
  const [beatPulse, setBeatPulse] = useState(false)
  const [calibSamples, setCalibSamples] = useState<number[]>([])
  const calibIntervalRef = useRef<number | null>(null)
  const lastBeatTimeRef = useRef<number>(0)
  const beatPeriodMs = 500 // 120 BPM metronome

  const update = <K extends keyof PlayerSettings>(key: K, value: PlayerSettings[K]) => {
    onChange({ ...settings, [key]: value })
  }

  // Listen for key rebinding
  useEffect(() => {
    if (!listeningSlot) return
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.code === 'Escape') {
        setListeningSlot(null)
        return
      }
      if (listeningSlot.group === '4B') {
        const next = [...settings.keys4B] as [string, string, string, string]
        next[listeningSlot.index] = e.code
        update('keys4B', next)
      } else if (listeningSlot.group === '6B') {
        const next = [...settings.keys6B] as [
          string,
          string,
          string,
          string,
          string,
          string,
        ]
        next[listeningSlot.index] = e.code
        update('keys6B', next)
      } else {
        update('feverKey', e.code)
      }
      setListeningSlot(null)
    }

    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [listeningSlot, settings])

  // Calibration metronome loop
  useEffect(() => {
    if (!calibrating) {
      if (calibIntervalRef.current) {
        clearInterval(calibIntervalRef.current)
        calibIntervalRef.current = null
      }
      return
    }

    audioManager.stopPreview()
    let beatCount = 0
    const fireBeat = () => {
      lastBeatTimeRef.current = performance.now()
      audioManager.playMetronomeClick(beatCount % 4 === 0, settings.musicVolume)
      beatCount += 1
      setBeatPulse(true)
      window.setTimeout(() => setBeatPulse(false), 110)
    }

    fireBeat()
    calibIntervalRef.current = window.setInterval(fireBeat, beatPeriodMs)

    const onTap = (e: KeyboardEvent) => {
      if (e.repeat) return
      if (e.code === 'Space' || e.code === 'KeyF' || e.code === 'KeyJ') {
        e.preventDefault()
        const now = performance.now()
        const elapsed = now - lastBeatTimeRef.current
        // Map signed delta into [-250ms, +250ms] around nearest beat
        const delta =
          elapsed > beatPeriodMs / 2 ? elapsed - beatPeriodMs : elapsed
        setCalibSamples((prev) => [...prev.slice(-11), Math.round(delta)])
      }
    }

    window.addEventListener('keydown', onTap)
    return () => {
      window.removeEventListener('keydown', onTap)
      if (calibIntervalRef.current) {
        clearInterval(calibIntervalRef.current)
        calibIntervalRef.current = null
      }
    }
  }, [calibrating, settings.musicVolume])

  const avgCalibMs =
    calibSamples.length >= 4
      ? Math.round(
          calibSamples.reduce((a, b) => a + b, 0) / calibSamples.length,
        )
      : null

  return (
    <div className="modal-backdrop" id="settings-modal">
      <div className="settings-modal">
        <div className="settings-header">
          <h2>SYSTEM &amp; SYNC SETTINGS</h2>
          <button
            type="button"
            className="btn-ghost-icon"
            id="btn-close-settings"
            onClick={() => {
              setCalibrating(false)
              onClose()
            }}
          >
            <X size={16} /> 닫기
          </button>
        </div>

        <div className="settings-tabs">
          <button
            type="button"
            className={`settings-tab ${tab === 'gameplay' ? 'active' : ''}`}
            id="tab-settings-gameplay"
            onClick={() => {
              setCalibrating(false)
              setTab('gameplay')
            }}
          >
            <Sliders size={14} style={{ marginRight: 6, verticalAlign: -2 }} />
            게임플레이 &amp; 오디오
          </button>
          <button
            type="button"
            className={`settings-tab ${tab === 'keys' ? 'active' : ''}`}
            id="tab-settings-keys"
            onClick={() => {
              setCalibrating(false)
              setTab('keys')
            }}
          >
            <Keyboard size={14} style={{ marginRight: 6, verticalAlign: -2 }} />
            4B / 6B 키 설정
          </button>
          <button
            type="button"
            className={`settings-tab ${tab === 'calibration' ? 'active' : ''}`}
            id="tab-settings-calibration"
            onClick={() => setTab('calibration')}
          >
            <Activity size={14} style={{ marginRight: 6, verticalAlign: -2 }} />
            싱크 보정 (Calibration)
          </button>
        </div>

        <div className="settings-body">
          {tab === 'gameplay' && (
            <>
              <div className="setting-row">
                <div className="setting-label-group">
                  <span className="setting-label">노트 배속 (Scroll Speed)</span>
                  <span className="setting-desc">
                    플레이 중에도 숫자 1 / 2 또는 ↑ / ↓ 키로 실시간 조절 가능
                  </span>
                </div>
                <div className="slider-wrap">
                  <input
                    type="range"
                    min={1.0}
                    max={9.0}
                    step={0.1}
                    value={settings.speed}
                    onChange={(e) => update('speed', Number(e.target.value))}
                  />
                  <span className="slider-value">{settings.speed.toFixed(1)}x</span>
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-label-group">
                  <span className="setting-label">글로벌 오디오 싱크 (Offset)</span>
                  <span className="setting-desc">
                    소리가 늦게 들리면 + 값, 빠르면 - 값으로 조절 (블루투스 이어폰 보정)
                  </span>
                </div>
                <div className="slider-wrap">
                  <input
                    type="range"
                    min={-200}
                    max={200}
                    step={5}
                    value={settings.audioOffsetMs}
                    onChange={(e) => update('audioOffsetMs', Number(e.target.value))}
                  />
                  <span className="slider-value">
                    {settings.audioOffsetMs > 0 ? `+${settings.audioOffsetMs}` : settings.audioOffsetMs} ms
                  </span>
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-label-group">
                  <span className="setting-label">음악 볼륨 (Music Volume)</span>
                </div>
                <div className="slider-wrap">
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={settings.musicVolume}
                    onChange={(e) => update('musicVolume', Number(e.target.value))}
                  />
                  <span className="slider-value">
                    {Math.round(settings.musicVolume * 100)}%
                  </span>
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-label-group">
                  <span className="setting-label">키음 효과 (Hitsound)</span>
                  <span className="setting-desc">노트 입력 시 선명한 아케이드 키 사운드 출력</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <button
                    type="button"
                    className={`btn-ghost-icon ${settings.hitsoundEnabled ? 'active' : ''}`}
                    onClick={() => update('hitsoundEnabled', !settings.hitsoundEnabled)}
                  >
                    {settings.hitsoundEnabled ? 'ON' : 'OFF'}
                  </button>
                  <div className="slider-wrap" style={{ minWidth: 140 }}>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      disabled={!settings.hitsoundEnabled}
                      value={settings.hitsoundVolume}
                      onChange={(e) => update('hitsoundVolume', Number(e.target.value))}
                    />
                    <span className="slider-value">
                      {Math.round(settings.hitsoundVolume * 100)}%
                    </span>
                  </div>
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-label-group">
                  <span className="setting-label">배경 어둡기 (BGA Dim)</span>
                  <span className="setting-desc">높을수록 노트 시인성이 올라갑니다</span>
                </div>
                <div className="slider-wrap">
                  <input
                    type="range"
                    min={0.35}
                    max={0.95}
                    step={0.05}
                    value={settings.bgaDim}
                    onChange={(e) => update('bgaDim', Number(e.target.value))}
                  />
                  <span className="slider-value">
                    {Math.round(settings.bgaDim * 100)}%
                  </span>
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-label-group">
                  <span className="setting-label">오토 피버 &amp; FAST/SLOW 표시</span>
                  <span className="setting-desc">
                    FEVER 게이지 가득 찰 때 자동 발동 및 판정 오차 방향 표시
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className={`btn-ghost-icon ${settings.autoFever ? 'active' : ''}`}
                    onClick={() => update('autoFever', !settings.autoFever)}
                  >
                    AUTO FEVER: {settings.autoFever ? 'ON' : 'OFF'}
                  </button>
                  <button
                    type="button"
                    className={`btn-ghost-icon ${settings.showFastSlow ? 'active' : ''}`}
                    onClick={() => update('showFastSlow', !settings.showFastSlow)}
                  >
                    FAST/SLOW: {settings.showFastSlow ? 'ON' : 'OFF'}
                  </button>
                </div>
              </div>
            </>
          )}

          {tab === 'keys' && (
            <>
              <div className="keybind-group">
                <div className="setting-label">4B MODE (4키)</div>
                <div className="keybind-row">
                  {settings.keys4B.map((code, idx) => {
                    const isListening =
                      listeningSlot?.group === '4B' && listeningSlot.index === idx
                    return (
                      <button
                        key={`4b-${idx}`}
                        type="button"
                        className={`keybind-slot ${isListening ? 'listening' : ''}`}
                        onClick={() => setListeningSlot({ group: '4B', index: idx })}
                      >
                        <span className="keybind-slot-lane">LANE {idx + 1}</span>
                        <span className="keybind-slot-key">
                          {isListening ? 'PRESS...' : formatKeyCode(code)}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="keybind-group">
                <div className="setting-label">6B MODE (6키)</div>
                <div className="keybind-row">
                  {settings.keys6B.map((code, idx) => {
                    const isListening =
                      listeningSlot?.group === '6B' && listeningSlot.index === idx
                    return (
                      <button
                        key={`6b-${idx}`}
                        type="button"
                        className={`keybind-slot ${isListening ? 'listening' : ''}`}
                        onClick={() => setListeningSlot({ group: '6B', index: idx })}
                      >
                        <span className="keybind-slot-lane">LANE {idx + 1}</span>
                        <span className="keybind-slot-key">
                          {isListening ? 'PRESS...' : formatKeyCode(code)}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-label-group">
                  <span className="setting-label">수동 FEVER 발동 키</span>
                  <span className="setting-desc">AUTO FEVER가 꺼져 있을 때 사용</span>
                </div>
                <button
                  type="button"
                  className={`keybind-slot ${
                    listeningSlot?.group === 'FEVER' ? 'listening' : ''
                  }`}
                  style={{ maxWidth: 140 }}
                  onClick={() => setListeningSlot({ group: 'FEVER', index: 0 })}
                >
                  <span className="keybind-slot-key">
                    {listeningSlot?.group === 'FEVER'
                      ? 'PRESS...'
                      : formatKeyCode(settings.feverKey)}
                  </span>
                </button>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() =>
                    onChange({
                      ...settings,
                      keys4B: [...DEFAULT_SETTINGS.keys4B],
                      keys6B: [...DEFAULT_SETTINGS.keys6B],
                      feverKey: DEFAULT_SETTINGS.feverKey,
                    })
                  }
                >
                  <RotateCcw size={14} /> 기본 키배치로 초기화
                </button>
              </div>
            </>
          )}

          {tab === 'calibration' && (
            <div className="calib-panel">
              <div className={`calib-pulse-ring ${beatPulse ? 'beat' : ''}`}>
                120
              </div>
              <div className="setting-label">
                메트로놈 박자에 맞춰 SPACE (또는 F / J) 키를 8회 이상 눌러주세요
              </div>
              <div className="setting-desc">
                측정된 샘플: {calibSamples.length}회 · 현재 글로벌 오프셋:{' '}
                <strong>{settings.audioOffsetMs} ms</strong>
              </div>

              {avgCalibMs !== null && (
                <div className="calib-result-badge">
                  권장 오프셋: {avgCalibMs > 0 ? `+${avgCalibMs}` : avgCalibMs} ms
                </div>
              )}

              <div style={{ display: 'flex', gap: 10 }}>
                <button
                  type="button"
                  className="btn-primary"
                  id="btn-toggle-calib"
                  onClick={() => {
                    if (!calibrating) setCalibSamples([])
                    setCalibrating((c) => !c)
                  }}
                >
                  {calibrating ? '측정 중지' : '싱크 측정 시작'}
                </button>
                {avgCalibMs !== null && (
                  <button
                    type="button"
                    className="btn-secondary"
                    id="btn-apply-calib"
                    onClick={() => {
                      const clamped = Math.max(
                        -200,
                        Math.min(200, Math.round(avgCalibMs / 5) * 5),
                      )
                      update('audioOffsetMs', clamped)
                      setCalibrating(false)
                    }}
                  >
                    권장값 ({Math.round(avgCalibMs / 5) * 5} ms) 적용
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
