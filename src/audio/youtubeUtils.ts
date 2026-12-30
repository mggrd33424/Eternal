/**
 * Official YouTube URL parsing, oEmbed metadata lookup, and IFrame Player API loader.
 */

export interface YouTubePlayerInstance {
  playVideo: () => void
  pauseVideo: () => void
  stopVideo: () => void
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void
  setVolume: (volume: number) => void
  mute: () => void
  unMute: () => void
  getCurrentTime: () => number
  getDuration: () => number
  getPlayerState: () => number
  destroy: () => void
}

interface YTGlobal {
  Player: new (
    element: string | HTMLElement,
    options: {
      videoId: string
      width?: string | number
      height?: string | number
      playerVars?: Record<string, string | number>
      events?: {
        onReady?: (event: { target: YouTubePlayerInstance }) => void
        onStateChange?: (event: { data: number; target: YouTubePlayerInstance }) => void
        onError?: (event: { data: number }) => void
      }
    },
  ) => YouTubePlayerInstance
  PlayerState: {
    UNSTARTED: -1
    ENDED: 0
    PLAYING: 1
    PAUSED: 2
    BUFFERING: 3
    CUED: 5
  }
}

declare global {
  interface Window {
    YT?: YTGlobal
    onYouTubeIframeAPIReady?: () => void
  }
}

/**
 * Extracts an 11-character YouTube video ID from any standard YouTube URL or raw ID.
 */
export function extractYouTubeVideoId(input: string): string | null {
  const trimmed = input.trim()
  if (!trimmed) return null

  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
    return trimmed
  }

  try {
    const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
    const url = new URL(normalized)
    const host = url.hostname.replace(/^www\./, '').toLowerCase()

    if (host === 'youtu.be') {
      const seg = url.pathname.split('/').filter(Boolean)[0]
      return seg && /^[a-zA-Z0-9_-]{11}$/.test(seg) ? seg : null
    }

    if (
      host === 'youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'music.youtube.com' ||
      host === 'youtube-nocookie.com'
    ) {
      const v = url.searchParams.get('v')
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v

      const parts = url.pathname.split('/').filter(Boolean)
      if (
        parts.length >= 2 &&
        (parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live' || parts[0] === 'v') &&
        /^[a-zA-Z0-9_-]{11}$/.test(parts[1])
      ) {
        return parts[1]
      }
    }
  } catch {
    return null
  }

  return null
}

export function getYouTubeThumbnailUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
}

export interface YouTubeOEmbedMeta {
  title: string
  artist: string
  thumbnailUrl: string
}

/**
 * Fetches official video title and channel name via YouTube's public oEmbed API.
 */
export async function fetchYouTubeMeta(videoId: string): Promise<YouTubeOEmbedMeta> {
  const fallback: YouTubeOEmbedMeta = {
    title: `YouTube Track (${videoId})`,
    artist: 'YouTube',
    thumbnailUrl: getYouTubeThumbnailUrl(videoId),
  }

  try {
    const endpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(
      `https://www.youtube.com/watch?v=${videoId}`,
    )}&format=json`
    const res = await fetch(endpoint)
    if (!res.ok) return fallback
    const data = (await res.json()) as {
      title?: string
      author_name?: string
      thumbnail_url?: string
    }

    let title = data.title?.trim() || fallback.title
    let artist = data.author_name?.trim() || fallback.artist

    // Clean common "Artist - Song Title (Official MV)" naming
    const dashIdx = title.indexOf(' - ')
    if (dashIdx > 1 && dashIdx < title.length - 3) {
      artist = title.slice(0, dashIdx).trim()
      title = title.slice(dashIdx + 3).trim()
    }
    artist = artist.replace(/\s*-\s*Topic$/i, '').trim()

    return {
      title,
      artist: artist || 'YouTube',
      thumbnailUrl: data.thumbnail_url || fallback.thumbnailUrl,
    }
  } catch {
    return fallback
  }
}

let ytApiPromise: Promise<YTGlobal> | null = null

/**
 * Lazily loads the official YouTube IFrame Player API once per page session.
 */
export function loadYouTubeIframeAPI(): Promise<YTGlobal> {
  if (window.YT && typeof window.YT.Player === 'function') {
    return Promise.resolve(window.YT)
  }
  if (ytApiPromise) return ytApiPromise

  ytApiPromise = new Promise<YTGlobal>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://www.youtube.com/iframe_api"]',
    )
    const prevCallback = window.onYouTubeIframeAPIReady

    const timer = window.setTimeout(() => {
      ytApiPromise = null
      reject(new Error('YouTube IFrame API 로드 시간이 초과되었습니다. 인터넷 연결을 확인해주세요.'))
    }, 12000)

    window.onYouTubeIframeAPIReady = () => {
      window.clearTimeout(timer)
      if (prevCallback) prevCallback()
      if (window.YT) {
        resolve(window.YT)
      } else {
        ytApiPromise = null
        reject(new Error('YouTube IFrame API 초기화 실패'))
      }
    }

    if (!existing) {
      const script = document.createElement('script')
      script.src = 'https://www.youtube.com/iframe_api'
      script.async = true
      script.onerror = () => {
        window.clearTimeout(timer)
        ytApiPromise = null
        reject(new Error('YouTube IFrame API 스크립트를 불러오지 못했습니다.'))
      }
      document.head.appendChild(script)
    }
  })

  return ytApiPromise
}

export function describeYouTubeEmbedError(code: number): string {
  if (code === 101 || code === 150 || code === 153) {
    return '이 영상은 업로더가 외부 임베드 재생을 차단해두었습니다. 같은 노래의 다른 영상(가사/오디오 영상 등) 주소를 사용해 주세요.'
  }
  if (code === 100) {
    return '삭제되었거나 비공개로 설정된 영상입니다.'
  }
  if (code === 2) {
    return '올바르지 않은 유튜브 영상 ID입니다.'
  }
  return `유튜브 플레이어 오류 (코드 ${code}). 인터넷 연결이나 다른 영상 주소를 확인해 주세요.`
}
