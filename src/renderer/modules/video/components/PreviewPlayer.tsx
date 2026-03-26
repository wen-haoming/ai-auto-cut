import { useState, useRef, useEffect, useCallback } from 'react'
import { Play, Pause, Volume2, VolumeX, Maximize2, SkipBack, SkipForward } from 'lucide-react'
import { message } from 'antd'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const electronAPI = (window as any).electronAPI as any

interface PreviewPlayerProps {
  currentTime: number
  videoPath?: string
  subtitle?: string
  /** 切片播放范围：限定只播放 start~end 区间，_ts 用于保证每次点击触发更新 */
  clipRange?: { start: number; end: number; _ts?: number } | null
  /** 播放时间更新回调（用于同步轨道编辑器游标） */
  onTimeUpdate?: (time: number) => void
}

function fmtTime(seconds: number): string {
  if (!seconds || isNaN(seconds)) return '00:00'
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
}

function fmtTimePrecise(seconds: number): string {
  if (!seconds || isNaN(seconds)) return '00:00.0'
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  const ms = Math.floor((seconds % 1) * 10)
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}.${ms}`
}

export function PreviewPlayer({ currentTime, videoPath, subtitle, clipRange, onTimeUpdate }: PreviewPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [duration, setDuration] = useState(0)
  const [playbackTime, setPlaybackTime] = useState(0)
  const [volume, setVolume] = useState(1)
  const [isMuted, setIsMuted] = useState(false)
  const [playbackRate, setPlaybackRate] = useState(1)
  const [hasVideo, setHasVideo] = useState(false)

  // 切片模式下的有效范围
  const rangeStart = clipRange?.start ?? 0
  const rangeEnd = clipRange?.end ?? duration
  const rangeDuration = rangeEnd - rangeStart

  const videoSrc = videoPath
    ? videoPath.startsWith('file://') || videoPath.startsWith('http')
      ? videoPath
      : `file://${videoPath}`
    : ''

  // 记录上一次的 videoSrc，用于检测视频源切换
  const prevVideoSrcRef = useRef(videoSrc)

  // 视频源变化时，重新加载视频并重置状态
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    // 仅在 videoSrc 实际变化时处理（跳过首次渲染）
    if (prevVideoSrcRef.current === videoSrc) return
    prevVideoSrcRef.current = videoSrc

    if (videoSrc) {
      // 重置播放状态
      setIsPlaying(false)
      setPlaybackTime(0)
      setDuration(0)
      setHasVideo(false)
      // 强制重新加载视频
      video.pause()
      video.load()
    } else {
      setHasVideo(false)
      setDuration(0)
      setPlaybackTime(0)
      setIsPlaying(false)
    }
  }, [videoSrc])

  // 外部 currentTime 变化时跳转
  useEffect(() => {
    const video = videoRef.current
    if (video && currentTime > 0 && Math.abs(video.currentTime - currentTime) > 0.5) {
      video.currentTime = currentTime
      setPlaybackTime(currentTime)
    }
  }, [currentTime])

  // 切片范围变化时，跳到切片起始位置（使用 _ts 保证每次点击都触发）
  useEffect(() => {
    const video = videoRef.current
    if (!video || !clipRange) return

    const seekAndPlay = () => {
      video.currentTime = clipRange.start
      setPlaybackTime(clipRange.start)
      // 自动开始播放切片
      video.play().catch(() => {})
      setIsPlaying(true)
    }

    // 如果视频已加载完毕（readyState >= 1），直接跳转
    if (video.readyState >= 1) {
      seekAndPlay()
    } else {
      // 视频还未加载完毕（可能刚切换了视频源），等 loadedmetadata 后再跳转
      const handler = () => {
        seekAndPlay()
        video.removeEventListener('loadedmetadata', handler)
      }
      video.addEventListener('loadedmetadata', handler)
      return () => video.removeEventListener('loadedmetadata', handler)
    }
  }, [clipRange?._ts])

  const handleTimeUpdate = useCallback(() => {
    const video = videoRef.current
    if (!video) return

    const t = video.currentTime
    setPlaybackTime(t)

    // 回传当前时间给外部（用于同步轨道编辑器）
    onTimeUpdate?.(t)

    // 切片模式：到达 endTime 时暂停
    if (clipRange && t >= clipRange.end) {
      video.pause()
      video.currentTime = clipRange.start
      setPlaybackTime(clipRange.start)
      setIsPlaying(false)
    }
  }, [clipRange, onTimeUpdate])

  const handleLoadedMetadata = useCallback(() => {
    const video = videoRef.current
    if (video) {
      setDuration(video.duration)
      setHasVideo(true)
    }
  }, [])

  const handleError = useCallback(() => setHasVideo(false), [])

  const togglePlay = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    if (isPlaying) {
      video.pause()
    } else {
      if (clipRange) {
        // 切片模式：限制在切片范围内
        if (video.currentTime < clipRange.start || video.currentTime >= clipRange.end) {
          video.currentTime = clipRange.start
          setPlaybackTime(clipRange.start)
        }
      }
      video.play().catch(() => {})
    }
    setIsPlaying(!isPlaying)
  }, [isPlaying, clipRange])

  // 空格键控制播放/暂停
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // 忽略在输入框中的空格
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || (e.target as HTMLElement)?.isContentEditable) return
      if (e.code === 'Space') {
        e.preventDefault()
        togglePlay()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [togglePlay])

  const handleSkip = useCallback(
    (delta: number) => {
      const video = videoRef.current
      if (!video) return
      let newTime = video.currentTime + delta
      if (clipRange) {
        newTime = Math.max(clipRange.start, Math.min(clipRange.end, newTime))
      } else {
        newTime = Math.max(0, Math.min(duration, newTime))
      }
      video.currentTime = newTime
      setPlaybackTime(newTime)
    },
    [duration, clipRange]
  )

  const toggleMute = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    video.muted = !isMuted
    setIsMuted(!isMuted)
  }, [isMuted])

  const handleRateChange = useCallback((e: React.ChangeEvent<HTMLSelectElement>) => {
    const rate = parseFloat(e.target.value)
    setPlaybackRate(rate)
    if (videoRef.current) videoRef.current.playbackRate = rate
  }, [])

  const handleFullscreen = useCallback(() => {
    const video = videoRef.current
    if (video) {
      if (video.requestFullscreen) video.requestFullscreen()
      else if ((video as any).webkitRequestFullscreen) (video as any).webkitRequestFullscreen()
    }
  }, [])

  const handleEnded = useCallback(() => setIsPlaying(false), [])

  return (
    <div className="overflow-hidden h-full flex flex-col bg-surface-850 rounded-lg">
      {/* 视频区域 — 自适应填充父容器 */}
      <div className="relative flex-1 min-h-0 bg-surface-950 flex items-center justify-center">
        {videoSrc && (
          <video
            ref={videoRef}
            src={videoSrc}
            className="absolute inset-0 w-full h-full object-contain bg-black"
            onTimeUpdate={handleTimeUpdate}
            onLoadedMetadata={handleLoadedMetadata}
            onEnded={handleEnded}
            onError={handleError}
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            preload="metadata"
          />
        )}

        {!videoSrc && (
          <div className="absolute inset-0 flex items-center justify-center">
            <div className="text-center">
              <div className="w-10 h-10 rounded bg-surface-800 flex items-center justify-center mx-auto mb-2 cursor-pointer hover:bg-surface-700 transition-colors">
                <Play className="w-5 h-5 text-text-dim ml-0.5" />
              </div>
              <p className="text-2xs text-text-dim">选择片段以预览</p>
            </div>
          </div>
        )}

        {videoSrc && !hasVideo && (
          <div className="absolute inset-0 flex items-center justify-center">
            <p className="text-2xs text-text-dim">加载中...</p>
          </div>
        )}

        {hasVideo && <div className="absolute inset-0 cursor-pointer z-10" onClick={togglePlay} />}

        {/* 切片标识 */}
        {clipRange && hasVideo && (
          <div className="absolute top-2 left-2 px-2 py-0.5 rounded bg-brand-blue/80 text-white text-2xs z-20 pointer-events-none">
            切片 {fmtTime(clipRange.start)} - {fmtTime(clipRange.end)}
          </div>
        )}

        {subtitle && (
          <div className="absolute bottom-6 left-1/2 -translate-x-1/2 px-3 py-1 rounded-sm bg-black/70 text-xs text-white text-center max-w-[80%] z-20 pointer-events-none">
            {subtitle}
          </div>
        )}
      </div>

      {/* 简洁控制栏 */}
      <div className="px-3 py-1 bg-surface-800 shrink-0">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <button onClick={() => handleSkip(-5)} className="text-text-muted hover:text-text-primary cursor-pointer bg-transparent border-none p-0">
              <SkipBack className="w-3 h-3" />
            </button>
            <button
              onClick={togglePlay}
              className="w-6 h-6 rounded-md bg-white flex items-center justify-center hover:bg-white/90 cursor-pointer border-none"
            >
              {isPlaying ? <Pause className="w-3 h-3 text-black" /> : <Play className="w-3 h-3 text-black ml-px" />}
            </button>
            <button onClick={() => handleSkip(5)} className="text-text-muted hover:text-text-primary cursor-pointer bg-transparent border-none p-0">
              <SkipForward className="w-3 h-3" />
            </button>
            <span className="text-2xs text-text-muted font-mono ml-1">
              {fmtTime(playbackTime)} / {fmtTime(duration)}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button onClick={toggleMute} className="text-text-muted hover:text-text-primary cursor-pointer bg-transparent border-none p-0">
              {isMuted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
            </button>
            <select
              value={playbackRate}
              onChange={handleRateChange}
              className="bg-surface-700 text-2xs text-text-muted rounded-sm px-1 py-0.5 border-none outline-none cursor-pointer"
            >
              <option value={0.5}>0.5x</option>
              <option value={0.75}>0.75x</option>
              <option value={1}>1.0x</option>
              <option value={1.25}>1.25x</option>
              <option value={1.5}>1.5x</option>
              <option value={2}>2.0x</option>
            </select>
            <button onClick={handleFullscreen} className="text-text-muted hover:text-text-primary cursor-pointer bg-transparent border-none p-0">
              <Maximize2 className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
