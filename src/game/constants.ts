import type { Difficulty, Grade, JudgeType, KeyMode } from '../types/game'

export const JUDGE_WINDOWS_MS = {
  MAX100: 32,
  MAX90: 58,
  MAX70: 88,
  MAX40: 122,
  MISS: 128,
} as const

export const JUDGE_SCORE: Record<JudgeType, number> = {
  MAX100: 300,
  MAX90: 260,
  MAX70: 180,
  MAX40: 100,
  BREAK: 0,
}

export const JUDGE_WEIGHT: Record<JudgeType, number> = {
  MAX100: 1.0,
  MAX90: 0.9,
  MAX70: 0.7,
  MAX40: 0.4,
  BREAK: 0,
}

export const JUDGE_LABEL: Record<JudgeType, string> = {
  MAX100: 'MAX 100%',
  MAX90: 'MAX 90%',
  MAX70: 'MAX 70%',
  MAX40: 'MAX 40%',
  BREAK: 'BREAK',
}

export const JUDGE_COLOR: Record<JudgeType, string> = {
  MAX100: '#FFD166',
  MAX90: '#38E8FF',
  MAX70: '#FB923C',
  MAX40: '#F87171',
  BREAK: '#FF3B5C',
}

export interface LaneTheme {
  fillTop: string
  fillBottom: string
  glow: string
  beam: string
  keyLabel: string
}

export const LANE_THEMES_4B: LaneTheme[] = [
  {
    fillTop: '#F8FAFC',
    fillBottom: '#CBD5E1',
    glow: 'rgba(241, 245, 249, 0.75)',
    beam: 'rgba(226, 232, 240, 0.22)',
    keyLabel: '#E2E8F0',
  },
  {
    fillTop: '#67E8F9',
    fillBottom: '#0284C7',
    glow: 'rgba(0, 216, 255, 0.85)',
    beam: 'rgba(0, 216, 255, 0.26)',
    keyLabel: '#38E8FF',
  },
  {
    fillTop: '#67E8F9',
    fillBottom: '#0284C7',
    glow: 'rgba(0, 216, 255, 0.85)',
    beam: 'rgba(0, 216, 255, 0.26)',
    keyLabel: '#38E8FF',
  },
  {
    fillTop: '#F8FAFC',
    fillBottom: '#CBD5E1',
    glow: 'rgba(241, 245, 249, 0.75)',
    beam: 'rgba(226, 232, 240, 0.22)',
    keyLabel: '#E2E8F0',
  },
]

export const LANE_THEMES_6B: LaneTheme[] = [
  {
    fillTop: '#F8FAFC',
    fillBottom: '#CBD5E1',
    glow: 'rgba(241, 245, 249, 0.75)',
    beam: 'rgba(226, 232, 240, 0.22)',
    keyLabel: '#E2E8F0',
  },
  {
    fillTop: '#67E8F9',
    fillBottom: '#0284C7',
    glow: 'rgba(0, 216, 255, 0.85)',
    beam: 'rgba(0, 216, 255, 0.26)',
    keyLabel: '#38E8FF',
  },
  {
    fillTop: '#FDE68A',
    fillBottom: '#D97706',
    glow: 'rgba(255, 176, 32, 0.88)',
    beam: 'rgba(255, 176, 32, 0.26)',
    keyLabel: '#FFC145',
  },
  {
    fillTop: '#FDE68A',
    fillBottom: '#D97706',
    glow: 'rgba(255, 176, 32, 0.88)',
    beam: 'rgba(255, 176, 32, 0.26)',
    keyLabel: '#FFC145',
  },
  {
    fillTop: '#67E8F9',
    fillBottom: '#0284C7',
    glow: 'rgba(0, 216, 255, 0.85)',
    beam: 'rgba(0, 216, 255, 0.26)',
    keyLabel: '#38E8FF',
  },
  {
    fillTop: '#F8FAFC',
    fillBottom: '#CBD5E1',
    glow: 'rgba(241, 245, 249, 0.75)',
    beam: 'rgba(226, 232, 240, 0.22)',
    keyLabel: '#E2E8F0',
  },
]

export function getLaneThemes(mode: KeyMode): LaneTheme[] {
  return mode === '4B' ? LANE_THEMES_4B : LANE_THEMES_6B
}

export const DIFFICULTY_META: Record<
  Difficulty,
  { label: string; fullName: string; color: string }
> = {
  NM: { label: 'NM', fullName: 'NORMAL', color: '#38D9A9' },
  HD: { label: 'HD', fullName: 'HARD', color: '#FFB020' },
  MX: { label: 'MX', fullName: 'MAXIMUM', color: '#FF5C5C' },
  SC: { label: 'SC', fullName: 'SPECIAL', color: '#38BDF8' },
}

export function calculateGrade(accuracy: number): Grade {
  if (accuracy >= 97) return 'S'
  if (accuracy >= 90) return 'A'
  if (accuracy >= 80) return 'B'
  if (accuracy >= 65) return 'C'
  return 'F'
}

export function formatKeyCode(code: string): string {
  if (code.startsWith('Key')) return code.slice(3)
  if (code.startsWith('Digit')) return code.slice(5)
  if (code === 'Space') return 'SPACE'
  if (code === 'Semicolon') return ';'
  if (code === 'Quote') return "'"
  if (code === 'Comma') return ','
  if (code === 'Period') return '.'
  if (code === 'Slash') return '/'
  if (code === 'ShiftLeft' || code === 'ShiftRight') return 'SHIFT'
  return code.toUpperCase()
}

export function formatDuration(sec: number): string {
  const safe = Math.max(0, Math.floor(sec))
  const m = Math.floor(safe / 60)
  const s = safe % 60
  return `${m}:${s.toString().padStart(2, '0')}`
}
