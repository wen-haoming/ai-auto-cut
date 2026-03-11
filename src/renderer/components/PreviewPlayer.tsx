import { useState, useRef, useEffect, useCallback } from 'react'
import { Play, Pause, Volume2, VolumeX, Maximize2, SkipBack, SkipForward } from 'lucide-react'

interface PreviewPlayerProps {
  currentTime: number
  videoPath?: string
  subtitle?: string
}

function fmtTime(seconds: number): string {
  if (!seconds || isNaN(seconds)) return '00:00'
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
}

export function PreviewPlayer({ currentTime, videoPath, subtitle }: PreviewPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const progressRef = useRef<HTMLDivElement>(null)

  const [isPlaying, setIsPlaying] = useState(false)
  const [duration, setDuration] = useState(0)
  const [playbackTime, setPlaybackTime] = useState(0)
  const [volume, setVolume] = useState(1)
  const [isMuted, setIsMuted] = useState(false)
  const [playbackRate, setPlaybackRate] = useState(1)
  const [isDragging, setIsDragging] = useState(false)
  const [hasVideo, setHasVideo] = useState(false)

  const videoSrc = videoPath
    ? videoPath.startsWith('file://') || videoPath.startsWith('http')
      ? videoPath
      : `file://${videoPath}`
    : ''

  useEffect(() => {
    const video = videoRef.current
    if (video && currentTime > 0 && Math.abs(video.currentTime - currentTime) > 0.5) {
      video.currentTime = currentTime
      setPlaybackTime(currentTime)
    }
  }, [currentTime])

  const handleTimeUpdate = useCallback(() => {
    const video = videoRef.current
    if (video && !isDragging) setPlaybackTime(video.currentTime)
  }, [isDragging])

  const handleLoadedMetadata = useCallback(() => {
    const video = videoRef.current
    if (video) { setDuration(video.duration); setHasVideo(true) }
  }, [])

  const handleError = useCallback(() => setHasVideo(false), [])

  const togglePlay = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    if (isPlaying) video.pause()
    else video.play().catch(() => {})
    setIsPlaying(!isPlaying)
  }, [isPlaying])

  const handleProgressClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const bar = progressRef.current
      const video = videoRef.current
      if (!bar || !video || !duration) return
      const rect = bar.getBoundingClientRect()
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
      const newTime = ratio * duration
      video.currentTime = newTime
      setPlaybackTime(newTime)
    },
    [duration]
  )

  const handleSkip = useCallback(
    (delta: number) => {
      const video = videoRef.current
      if (!video) return
      video.currentTime = Math.max(0, Math.min(duration, video.currentTime + delta))
      setPlaybackTime(video.currentTime)
    },
    [duration]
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

  const progressPercent = duration > 0 ? (playbackTime / duration) * 100 : 0

  return (
    <div className="panel-card overflow-hidden">
      {/* 视频区域 */}
      <div className="relative w-full aspect-video bg-surface-950 flex items-center justify-center">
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

        {subtitle && (
          <div className="absolute bottom-6 left-1/2 -translate-x-1/2 px-3 py-1 rounded-sm bg-black/70 text-xs text-white text-center max-w-[80%] z-20 pointer-events-none">
            {subtitle}
          </div>
        )}
      </div>

      {/* 控制栏 */}
      <div className="px-3 py-1.5 bg-surface-800 border-t border-surface-700">
        {/* 进度条 */}
        <div
          ref={progressRef}
          className="w-full h-1 bg-surface-700 rounded-sm mb-1.5 cursor-pointer group relative"
          onClick={handleProgressClick}
        >
          <div
            className="h-full bg-brand-blue rounded-sm relative"
            style={{ width: `${progressPercent}%` }}
          >
            <div className="absolute right-0 top-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-brand-blue opacity-0 group-hover:opacity-100 transition-opacity" />
          </div>
        </div>

        {/* 控制按钮 */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <button onClick={() => handleSkip(-10)} className="text-text-muted hover:text-text-primary cursor-pointer bg-transparent border-none p-0">
              <SkipBack className="w-3 h-3" />
            </button>
            <button
              onClick={togglePlay}
              className="w-6 h-6 rounded-sm bg-brand-blue flex items-center justify-center hover:bg-brand-blue/80 cursor-pointer border-none"
            >
              {isPlaying ? <Pause className="w-3 h-3 text-white" /> : <Play className="w-3 h-3 text-white ml-px" />}
            </button>
            <button onClick={() => handleSkip(10)} className="text-text-muted hover:text-text-primary cursor-pointer bg-transparent border-none p-0">
              <SkipForward className="w-3 h-3" />
            </button>
            <span className="text-2xs text-text-muted font-mono ml-1">
              {fmtTime(playbackTime)} / {fmtTime(duration)}
            </span>
          </div>

          <div className="flex items-center gap-2">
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
