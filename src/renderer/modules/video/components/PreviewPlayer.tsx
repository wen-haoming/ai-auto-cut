import { useState, useRef, useEffect, useCallback } from 'react'
import { Play, Pause, Volume2, VolumeX, Maximize2, SkipBack, SkipForward, Scissors, Download } from 'lucide-react'
import { message, Tooltip } from 'antd'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const electronAPI = (window as any).electronAPI as any

interface PreviewPlayerProps {
  currentTime: number
  videoPath?: string
  subtitle?: string
  /** 切片播放范围：限定只播放 start~end 区间，_ts 用于保证每次点击触发更新 */
  clipRange?: { start: number; end: number; _ts?: number } | null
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

export function PreviewPlayer({ currentTime, videoPath, subtitle, clipRange }: PreviewPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const clipProgressRef = useRef<HTMLDivElement>(null)
  const totalProgressRef = useRef<HTMLDivElement>(null)
  const trimBarRef = useRef<HTMLDivElement>(null)

  const [isPlaying, setIsPlaying] = useState(false)
  const [duration, setDuration] = useState(0)
  const [playbackTime, setPlaybackTime] = useState(0)
  const [volume, setVolume] = useState(1)
  const [isMuted, setIsMuted] = useState(false)
  const [playbackRate, setPlaybackRate] = useState(1)
  const [isDragging, setIsDragging] = useState(false)
  const [hasVideo, setHasVideo] = useState(false)

  // 裁切模式状态
  const [trimMode, setTrimMode] = useState(false)
  const [trimStart, setTrimStart] = useState(0)
  const [trimEnd, setTrimEnd] = useState(0)
  const [trimDragging, setTrimDragging] = useState<'left' | 'right' | 'middle' | null>(null)
  const [isExporting, setIsExporting] = useState(false)

  // 切片模式下的有效范围
  const rangeStart = clipRange?.start ?? 0
  const rangeEnd = clipRange?.end ?? duration
  const rangeDuration = rangeEnd - rangeStart
  const isClipMode = !!clipRange && rangeDuration > 0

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
      setTrimMode(false)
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
      // 初始化裁切范围为当前切片范围
      setTrimStart(clipRange.start)
      setTrimEnd(clipRange.end)
      // 退出裁切模式
      setTrimMode(false)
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
    if (!video || isDragging) return

    const t = video.currentTime
    setPlaybackTime(t)

    // 切片模式且非裁切模式：到达 endTime 时暂停
    if (clipRange && !trimMode && t >= clipRange.end) {
      video.pause()
      video.currentTime = clipRange.start
      setPlaybackTime(clipRange.start)
      setIsPlaying(false)
    }

    // 裁切模式：到达裁切终点时暂停
    if (trimMode && t >= trimEnd) {
      video.pause()
      video.currentTime = trimStart
      setPlaybackTime(trimStart)
      setIsPlaying(false)
    }
  }, [isDragging, clipRange, trimMode, trimStart, trimEnd])

  const handleLoadedMetadata = useCallback(() => {
    const video = videoRef.current
    if (video) {
      setDuration(video.duration)
      setHasVideo(true)
      // 如果没有切片范围，初始化裁切范围为全视频
      if (!clipRange) {
        setTrimStart(0)
        setTrimEnd(video.duration)
      }
    }
  }, [clipRange])

  const handleError = useCallback(() => setHasVideo(false), [])

  const togglePlay = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    if (isPlaying) {
      video.pause()
    } else {
      if (trimMode) {
        // 裁切模式：限制在裁切范围内播放
        if (video.currentTime < trimStart || video.currentTime >= trimEnd) {
          video.currentTime = trimStart
          setPlaybackTime(trimStart)
        }
      } else if (clipRange) {
        // 切片模式：限制在切片范围内
        if (video.currentTime < clipRange.start || video.currentTime >= clipRange.end) {
          video.currentTime = clipRange.start
          setPlaybackTime(clipRange.start)
        }
      }
      video.play().catch(() => {})
    }
    setIsPlaying(!isPlaying)
  }, [isPlaying, clipRange, trimMode, trimStart, trimEnd])

  // 切片进度条：点击/拖拽映射到切片范围
  const calcClipTimeFromEvent = useCallback(
    (e: MouseEvent | React.MouseEvent<HTMLDivElement>) => {
      const bar = clipProgressRef.current
      if (!bar || !clipRange) return null
      const rect = bar.getBoundingClientRect()
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
      return clipRange.start + ratio * rangeDuration
    },
    [clipRange, rangeDuration]
  )

  // 总视频进度条：点击/拖拽映射到整个视频
  const calcTotalTimeFromEvent = useCallback(
    (e: MouseEvent | React.MouseEvent<HTMLDivElement>) => {
      const bar = totalProgressRef.current
      if (!bar || duration <= 0) return null
      const rect = bar.getBoundingClientRect()
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
      return ratio * duration
    },
    [duration]
  )

  // 通用拖拽处理
  const createDragHandler = useCallback(
    (calcTime: (e: MouseEvent | React.MouseEvent<HTMLDivElement>) => number | null) => {
      return (e: React.MouseEvent<HTMLDivElement>) => {
        e.preventDefault()
        setIsDragging(true)

        const newTime = calcTime(e)
        if (newTime !== null && videoRef.current) {
          videoRef.current.currentTime = newTime
          setPlaybackTime(newTime)
        }

        const handleMouseMove = (moveEvent: MouseEvent) => {
          const t = calcTime(moveEvent)
          if (t !== null && videoRef.current) {
            videoRef.current.currentTime = t
            setPlaybackTime(t)
          }
        }

        const handleMouseUp = () => {
          setIsDragging(false)
          document.removeEventListener('mousemove', handleMouseMove)
          document.removeEventListener('mouseup', handleMouseUp)
        }

        document.addEventListener('mousemove', handleMouseMove)
        document.addEventListener('mouseup', handleMouseUp)
      }
    },
    []
  )

  const handleClipProgressMouseDown = createDragHandler(calcClipTimeFromEvent)
  const handleTotalProgressMouseDown = createDragHandler(calcTotalTimeFromEvent)

  const handleSkip = useCallback(
    (delta: number) => {
      const video = videoRef.current
      if (!video) return
      let newTime = video.currentTime + delta
      if (trimMode) {
        newTime = Math.max(trimStart, Math.min(trimEnd, newTime))
      } else if (clipRange) {
        newTime = Math.max(clipRange.start, Math.min(clipRange.end, newTime))
      } else {
        newTime = Math.max(0, Math.min(duration, newTime))
      }
      video.currentTime = newTime
      setPlaybackTime(newTime)
    },
    [duration, clipRange, trimMode, trimStart, trimEnd]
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

  // ========== 裁切时间轴拖拽 ==========
  const handleTrimDragStart = useCallback(
    (handle: 'left' | 'right' | 'middle', e: React.MouseEvent) => {
      e.preventDefault()
      e.stopPropagation()
      setTrimDragging(handle)

      // 拖拽时暂停视频
      if (videoRef.current && isPlaying) {
        videoRef.current.pause()
        setIsPlaying(false)
      }

      const bar = trimBarRef.current
      if (!bar) return
      const barRect = bar.getBoundingClientRect()
      const barWidth = barRect.width

      // 裁切范围：如果在切片模式下，限制在切片范围内；否则整个视频
      const minTime = isClipMode ? rangeStart : 0
      const maxTime = isClipMode ? rangeEnd : duration
      const totalRange = maxTime - minTime

      const startTrimStart = trimStart
      const startTrimEnd = trimEnd
      const startX = e.clientX

      const handleMouseMove = (moveEvent: MouseEvent) => {
        const deltaX = moveEvent.clientX - startX
        const deltaTime = (deltaX / barWidth) * totalRange
        const minDuration = 0.5 // 最小裁切时长 0.5 秒

        if (handle === 'left') {
          const newStart = Math.max(minTime, Math.min(startTrimEnd - minDuration, startTrimStart + deltaTime))
          setTrimStart(newStart)
          if (videoRef.current) {
            videoRef.current.currentTime = newStart
            setPlaybackTime(newStart)
          }
        } else if (handle === 'right') {
          const newEnd = Math.min(maxTime, Math.max(startTrimStart + minDuration, startTrimEnd + deltaTime))
          setTrimEnd(newEnd)
          if (videoRef.current) {
            videoRef.current.currentTime = newEnd
            setPlaybackTime(newEnd)
          }
        } else if (handle === 'middle') {
          const selectedDuration = startTrimEnd - startTrimStart
          let newStart = startTrimStart + deltaTime
          let newEnd = startTrimEnd + deltaTime
          if (newStart < minTime) {
            newStart = minTime
            newEnd = minTime + selectedDuration
          }
          if (newEnd > maxTime) {
            newEnd = maxTime
            newStart = maxTime - selectedDuration
          }
          setTrimStart(newStart)
          setTrimEnd(newEnd)
          if (videoRef.current) {
            videoRef.current.currentTime = newStart
            setPlaybackTime(newStart)
          }
        }
      }

      const handleMouseUp = () => {
        setTrimDragging(null)
        document.removeEventListener('mousemove', handleMouseMove)
        document.removeEventListener('mouseup', handleMouseUp)
        document.body.style.cursor = ''
        document.body.style.userSelect = ''
      }

      document.addEventListener('mousemove', handleMouseMove)
      document.addEventListener('mouseup', handleMouseUp)
      document.body.style.cursor = handle === 'middle' ? 'grabbing' : 'col-resize'
      document.body.style.userSelect = 'none'
    },
    [isPlaying, duration, isClipMode, rangeStart, rangeEnd, trimStart, trimEnd]
  )

  // 裁切导出
  const handleTrimExport = useCallback(async () => {
    if (!videoPath || isExporting) return
    setIsExporting(true)
    try {
      if (!electronAPI?.trimExport) {
        message.error('裁切导出功能不可用')
        return
      }
      const result = await electronAPI.trimExport(videoPath, trimStart, trimEnd)
      message.success(`裁切导出成功！时长 ${fmtTime(result.duration)}`)
    } catch (err: any) {
      message.error('裁切导出失败: ' + (err?.message || '未知错误'))
    } finally {
      setIsExporting(false)
    }
  }, [videoPath, trimStart, trimEnd, isExporting])

  // 进入/退出裁切模式
  const toggleTrimMode = useCallback(() => {
    if (!trimMode) {
      // 进入裁切模式：初始化裁切范围
      if (isClipMode) {
        setTrimStart(rangeStart)
        setTrimEnd(rangeEnd)
      } else {
        setTrimStart(0)
        setTrimEnd(duration)
      }
    }
    setTrimMode(!trimMode)
  }, [trimMode, isClipMode, rangeStart, rangeEnd, duration])

  // 切片进度百分比（相对于切片范围）
  const clipProgressPercent = (() => {
    if (!isClipMode) return 0
    return Math.max(0, Math.min(100, ((playbackTime - rangeStart) / rangeDuration) * 100))
  })()

  // 总视频进度百分比
  const totalProgressPercent = duration > 0 ? (playbackTime / duration) * 100 : 0

  // 切片在总视频中的位置百分比
  const clipStartPercent = duration > 0 ? (rangeStart / duration) * 100 : 0
  const clipWidthPercent = duration > 0 ? (rangeDuration / duration) * 100 : 0

  // 裁切手柄百分比（相对于裁切时间轴的容器）
  const trimBaseStart = isClipMode ? rangeStart : 0
  const trimBaseEnd = isClipMode ? rangeEnd : duration
  const trimBaseDuration = trimBaseEnd - trimBaseStart
  const trimLeftPercent = trimBaseDuration > 0 ? ((trimStart - trimBaseStart) / trimBaseDuration) * 100 : 0
  const trimRightPercent = trimBaseDuration > 0 ? ((trimEnd - trimBaseStart) / trimBaseDuration) * 100 : 100
  const trimWidthPercent = trimRightPercent - trimLeftPercent
  // 播放指针在裁切时间轴中的位置
  const trimPlayheadPercent = trimBaseDuration > 0 ? ((playbackTime - trimBaseStart) / trimBaseDuration) * 100 : 0

  // 显示时间
  const displayClipTime = isClipMode ? playbackTime - rangeStart : playbackTime
  const displayClipDuration = isClipMode ? rangeDuration : duration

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
        {clipRange && hasVideo && !trimMode && (
          <div className="absolute top-2 left-2 px-2 py-0.5 rounded bg-brand-blue/80 text-white text-2xs z-20 pointer-events-none">
            切片 {fmtTime(clipRange.start)} - {fmtTime(clipRange.end)}
          </div>
        )}

        {/* 裁切模式标识 */}
        {trimMode && hasVideo && (
          <div className="absolute top-2 left-2 px-2 py-0.5 rounded bg-functional-warning/90 text-white text-2xs z-20 pointer-events-none flex items-center gap-1">
            <Scissors className="w-3 h-3" />
            裁切 {fmtTimePrecise(trimStart)} - {fmtTimePrecise(trimEnd)}
            <span className="opacity-70 ml-1">({fmtTime(trimEnd - trimStart)})</span>
          </div>
        )}

        {subtitle && (
          <div className="absolute bottom-6 left-1/2 -translate-x-1/2 px-3 py-1 rounded-sm bg-black/70 text-xs text-white text-center max-w-[80%] z-20 pointer-events-none">
            {subtitle}
          </div>
        )}
      </div>

      {/* 控制栏 */}
      <div className="px-3 py-1.5 bg-surface-800 shrink-0">
        {/* ====== 双轨道进度条 ====== */}
        {!trimMode && (
          <div className="space-y-1 mb-1.5">
            {/* 轨道 1：切片进度条（仅切片模式下显示） */}
            {isClipMode && (
              <div className="flex items-center gap-2">
                <span className="text-2xs text-brand-blue font-medium w-6 shrink-0">切片</span>
                <div
                  ref={clipProgressRef}
                  className="flex-1 h-2 bg-surface-700 rounded-sm cursor-pointer group relative"
                  onMouseDown={handleClipProgressMouseDown}
                >
                  <div
                    className="h-full bg-brand-blue rounded-sm relative transition-none"
                    style={{ width: `${clipProgressPercent}%` }}
                  >
                    <div
                      className="absolute right-0 top-1/2 -translate-y-1/2 w-3 h-3 rounded-full bg-white shadow-md opacity-0 group-hover:opacity-100 transition-opacity"
                      style={{ opacity: isDragging ? 1 : undefined }}
                    />
                  </div>
                </div>
                <span className="text-2xs text-text-muted font-mono w-[90px] text-right shrink-0">
                  {fmtTime(Math.max(0, displayClipTime))} / {fmtTime(displayClipDuration)}
                </span>
              </div>
            )}

            {/* 轨道 2：总视频进度条 */}
            <div className="flex items-center gap-2">
              <span className={`text-2xs font-medium w-6 shrink-0 ${isClipMode ? 'text-text-muted' : 'text-brand-blue'}`}>
                {isClipMode ? '总览' : ''}
              </span>
              <div
                ref={totalProgressRef}
                className={`flex-1 ${isClipMode ? 'h-1.5' : 'h-2'} bg-surface-700 rounded-sm cursor-pointer group relative`}
                onMouseDown={handleTotalProgressMouseDown}
              >
                {isClipMode && (
                  <div
                    className="absolute top-0 h-full bg-brand-blue/15 rounded-sm pointer-events-none"
                    style={{ left: `${clipStartPercent}%`, width: `${clipWidthPercent}%` }}
                  />
                )}
                {isClipMode && (
                  <div className="absolute top-0 h-full w-px bg-brand-blue/50 pointer-events-none" style={{ left: `${clipStartPercent}%` }} />
                )}
                {isClipMode && (
                  <div className="absolute top-0 h-full w-px bg-brand-blue/50 pointer-events-none" style={{ left: `${clipStartPercent + clipWidthPercent}%` }} />
                )}
                <div
                  className={`h-full rounded-sm relative transition-none ${isClipMode ? 'bg-surface-500' : 'bg-brand-blue'}`}
                  style={{ width: `${totalProgressPercent}%` }}
                >
                  {!isClipMode && (
                    <div
                      className="absolute right-0 top-1/2 -translate-y-1/2 w-3 h-3 rounded-full bg-white shadow-md opacity-0 group-hover:opacity-100 transition-opacity"
                      style={{ opacity: isDragging ? 1 : undefined }}
                    />
                  )}
                </div>
              </div>
              <span className={`text-2xs font-mono shrink-0 ${isClipMode ? 'text-text-dim w-[90px] text-right' : 'text-text-muted'}`}>
                {fmtTime(playbackTime)} / {fmtTime(duration)}
              </span>
            </div>
          </div>
        )}

        {/* ====== 裁切时间轴（剪映风格） ====== */}
        {trimMode && (
          <div className="mb-1.5">
            {/* 时间刻度 */}
            <div className="flex items-center justify-between mb-0.5 px-0.5">
              <span className="text-2xs text-functional-warning font-mono">{fmtTimePrecise(trimStart)}</span>
              <span className="text-2xs text-text-dim font-mono">
                时长 {fmtTime(trimEnd - trimStart)}
              </span>
              <span className="text-2xs text-functional-warning font-mono">{fmtTimePrecise(trimEnd)}</span>
            </div>

            {/* 裁切轨道 */}
            <div ref={trimBarRef} className="relative h-10 select-none">
              {/* 底层：整段视频/切片的灰色背景 */}
              <div className="absolute inset-0 bg-surface-700 rounded overflow-hidden">
                {/* 模拟波形/缩略图条纹（视觉效果） */}
                <div className="absolute inset-0 flex items-center">
                  {Array.from({ length: 60 }, (_, i) => (
                    <div
                      key={i}
                      className="flex-1 mx-px bg-surface-600 rounded-sm"
                      style={{
                        height: `${20 + Math.sin(i * 0.5) * 30 + Math.random() * 20}%`,
                        opacity: 0.5
                      }}
                    />
                  ))}
                </div>
              </div>

              {/* 未选中区域：左侧暗色遮罩 */}
              <div
                className="absolute top-0 bottom-0 left-0 bg-black/50 rounded-l z-10 pointer-events-none"
                style={{ width: `${trimLeftPercent}%` }}
              />

              {/* 未选中区域：右侧暗色遮罩 */}
              <div
                className="absolute top-0 bottom-0 right-0 bg-black/50 rounded-r z-10 pointer-events-none"
                style={{ width: `${100 - trimRightPercent}%` }}
              />

              {/* 选中区域框 */}
              <div
                className="absolute top-0 bottom-0 z-20"
                style={{ left: `${trimLeftPercent}%`, width: `${trimWidthPercent}%` }}
              >
                {/* 上下边框 */}
                <div className="absolute top-0 left-0 right-0 h-0.5 bg-functional-warning" />
                <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-functional-warning" />

                {/* 可拖拽中间区域 */}
                <div
                  className="absolute inset-x-3 inset-y-0 cursor-grab active:cursor-grabbing"
                  onMouseDown={(e) => handleTrimDragStart('middle', e)}
                />

                {/* 左手柄 */}
                <div
                  className="absolute left-0 top-0 bottom-0 w-3 bg-functional-warning rounded-l cursor-col-resize flex items-center justify-center hover:brightness-110 transition-all z-30"
                  onMouseDown={(e) => handleTrimDragStart('left', e)}
                >
                  <div className="w-0.5 h-4 bg-white/80 rounded-full" />
                </div>

                {/* 右手柄 */}
                <div
                  className="absolute right-0 top-0 bottom-0 w-3 bg-functional-warning rounded-r cursor-col-resize flex items-center justify-center hover:brightness-110 transition-all z-30"
                  onMouseDown={(e) => handleTrimDragStart('right', e)}
                >
                  <div className="w-0.5 h-4 bg-white/80 rounded-full" />
                </div>
              </div>

              {/* 播放指针 */}
              <div
                className="absolute top-0 bottom-0 w-0.5 bg-white z-30 pointer-events-none"
                style={{ left: `${Math.max(0, Math.min(100, trimPlayheadPercent))}%` }}
              >
                <div className="absolute -top-0.5 left-1/2 -translate-x-1/2 w-2 h-2 bg-white rounded-full shadow" />
              </div>
            </div>
          </div>
        )}

        {/* 控制按钮 */}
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
            {!trimMode && !isClipMode && (
              <span className="text-2xs text-text-muted font-mono ml-1">
                {fmtTime(playbackTime)} / {fmtTime(duration)}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {/* 裁切按钮 */}
            {hasVideo && (
              <Tooltip title={trimMode ? '退出裁切' : '裁切'}>
                <button
                  onClick={toggleTrimMode}
                  className={`p-1 rounded-sm cursor-pointer border-none transition-colors ${
                    trimMode
                      ? 'bg-functional-warning/20 text-functional-warning'
                      : 'bg-transparent text-text-muted hover:text-text-primary hover:bg-surface-700'
                  }`}
                >
                  <Scissors className="w-3.5 h-3.5" />
                </button>
              </Tooltip>
            )}

            {/* 裁切导出按钮 */}
            {trimMode && (
              <Tooltip title={`导出 ${fmtTimePrecise(trimStart)} - ${fmtTimePrecise(trimEnd)}`}>
                <button
                  onClick={handleTrimExport}
                  disabled={isExporting}
                  className="flex items-center gap-1 px-2 py-1 rounded-sm bg-functional-warning text-white text-2xs font-medium cursor-pointer border-none hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
                >
                  <Download className="w-3 h-3" />
                  {isExporting ? '导出中...' : '导出裁切'}
                </button>
              </Tooltip>
            )}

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
